import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createApp } from './server/app.js';
import { env } from './server/env.js';
import { runTaxJob } from './server/lib/sri/declaraciones.js';
import { runAppointmentReminders } from './server/lib/reminders.js';
import { runSubscriptionJob } from './server/routes/subscriptions.js';
import { renderPage } from './server/seo.js';

/** Rutas que corresponden a la SPA (no API, no archivos estáticos). */
const isPageRequest = (req: express.Request) =>
  req.method === 'GET' && !req.originalUrl.startsWith('/api') && !path.extname(req.path);

async function startServer() {
  const app = createApp();

  if (!env.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'custom' });
    app.use(vite.middlewares);
    // SPA + SEO: cada página recibe sus meta etiquetas y datos estructurados desde el servidor
    app.get('*', async (req, res, next) => {
      if (!isPageRequest(req)) return next();
      try {
        const template = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf-8');
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        const { html, status } = await renderPage(transformed, req.originalUrl);
        res.status(status).set({ 'Content-Type': 'text/html' }).end(html);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    // El build renombra index.html → app.html para que siempre pase por el render SEO
    const templatePath = fs.existsSync(path.join(distPath, 'app.html'))
      ? path.join(distPath, 'app.html')
      : path.join(distPath, 'index.html');
    const template = fs.readFileSync(templatePath, 'utf-8');
    app.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '1y' }));
    app.use(express.static(distPath, { index: false, maxAge: '1h' }));
    app.get('*', async (req, res, next) => {
      if (!isPageRequest(req)) return next();
      const { html, status } = await renderPage(template, req.originalUrl);
      res.status(status).set({ 'Content-Type': 'text/html', 'Cache-Control': 'public, max-age=60' }).end(html);
    });
  }

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`[ReservasEC] Servidor en http://localhost:${env.port}`);
    if (!env.supabaseServiceRoleKey) {
      console.warn('⚠️  Falta SUPABASE_SERVICE_ROLE_KEY: pagos, leads, notificaciones y facturación SRI no funcionarán.');
      return;
    }
    // Tarea tributaria (reintentos SRI, declaraciones y recordatorios): al iniciar y cada 12 horas.
    // En Vercel se usa Vercel Cron (vercel.json → /api/cron/tax).
    const runJob = () =>
      runTaxJob()
        .then((r) => console.log(`[SRI] tarea diaria: ${r.businesses} negocios, ${r.invoicesRetried} facturas reintentadas, ${r.reminders} recordatorios${r.errors.length ? `, errores: ${r.errors.join('; ')}` : ''}`))
        .catch((e) => console.warn('[SRI] tarea diaria falló:', e.message || e))
        .then(() => runSubscriptionJob())
        .then(() => runAppointmentReminders())
        .then((r) => console.log(`[Citas] recordatorios enviados: ${r.sent}`))
        .catch((e) => console.warn('[Tareas] planes o recordatorios fallaron:', e.message || e));
    setTimeout(runJob, 60_000);
    setInterval(runJob, 12 * 3600_000);
  });
}

startServer();
