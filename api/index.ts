// Función serverless de Vercel: expone la API (/api/*), robots.txt, sitemap.xml
// y el render SEO de las páginas de la SPA.
import fs from 'node:fs';
import path from 'node:path';
import { createApp } from '../server/app.js';
import { renderPage } from '../server/seo.js';

const app = createApp();

let template: string | null = null;
function loadTemplate(): string {
  if (template) return template;
  const candidates = [path.join(process.cwd(), 'dist', 'app.html'), path.join(process.cwd(), 'dist', 'index.html')];
  const file = candidates.find((f) => fs.existsSync(f));
  if (!file) throw new Error('No se encontró dist/app.html (¿se ejecutó el build?)');
  template = fs.readFileSync(file, 'utf-8');
  return template;
}

app.get('*', async (req, res, next) => {
  if (req.originalUrl.startsWith('/api') || path.extname(req.path)) return next();
  try {
    const { html, status } = await renderPage(loadTemplate(), req.originalUrl);
    res.status(status).set({ 'Content-Type': 'text/html', 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' }).end(html);
  } catch (err) {
    next(err);
  }
});

export default app;
