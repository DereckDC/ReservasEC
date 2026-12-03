// Renombra dist/index.html → dist/app.html para que todas las páginas pasen por el
// render SEO del servidor (si index.html existiera, Vercel lo serviría estático sin meta por página).
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve('dist');
const from = path.join(dist, 'index.html');
const to = path.join(dist, 'app.html');
if (fs.existsSync(from)) {
  fs.renameSync(from, to);
  console.log('postbuild: dist/index.html → dist/app.html');
}
