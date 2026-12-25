import express from 'express';
import { env } from './env.js';
import { errorMiddleware } from './lib/http.js';
import { isAdminConfigured } from './lib/supabase.js';
import { contentSecurityPolicy } from './lib/csp.js';
import { authRouter } from './routes/auth.js';
import { leadsRouter } from './routes/leads.js';
import { notificationsRouter } from './routes/notifications.js';
import { paymentsRouter } from './routes/payments.js';
import { sriRouter } from './routes/sri.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { usersRouter } from './routes/users.js';
import { seoRouter } from './seo.js';

/** Crea la app Express con todas las rutas /api. Se usa en local (server.ts) y en Vercel (api/index.ts). */
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // 300 KB: suficiente para la firma electrónica .p12 en base64
  app.use(express.json({ limit: '300kb' }));

  // Cabeceras de seguridad. PayPhone exige Referrer-Policy "origin" u "origin-when-cross-origin".
  // La política de contenido solo se aplica en producción: Vite inyecta scripts en desarrollo.
  const csp = env.isProduction ? contentSecurityPolicy() : null;
  app.use((_req, res, next) => {
    if (csp) res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Referrer-Policy', 'origin-when-cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
    next();
  });

  const api = express.Router();
  api.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
      supabaseAdmin: isAdminConfigured(),
      mockPayments: env.allowMockPayments,
    });
  });
  api.use(authRouter);
  api.use(notificationsRouter);
  api.use(paymentsRouter);
  api.use(leadsRouter);
  api.use(sriRouter);
  api.use(subscriptionsRouter);
  api.use(usersRouter);
  api.use((_req, res) => {
    res.status(404).json({ success: false, error: 'Ruta no encontrada' });
  });

  app.use('/api', api);
  app.use(seoRouter); // /robots.txt y /sitemap.xml
  app.use(errorMiddleware);
  return app;
}
