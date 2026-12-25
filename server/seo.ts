/**
 * SEO del lado del servidor para la SPA.
 * Para cada URL inyecta en el HTML: título, descripción, canonical, robots, Open Graph,
 * Twitter Card, datos estructurados (Schema.org) y un contenido inicial legible por bots.
 * También genera robots.txt y sitemap.xml con los negocios visibles.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Router, type Request, type Response } from 'express';
import { DEFAULT_OG_IMAGE, FAQS, HOME_SEO, LANDING_SEO, PLANS } from '../src/content/landing.js';
import { LEGAL_DOCUMENTS, type LegalDocument } from '../src/content/legal.js';
import { env } from './env.js';
import { escapeHtml } from './lib/email.js';

const SITE_NAME = 'ReservasEC';
const PRIVATE_ROUTES = ['admin', 'superadmin', 'my-appointments', 'restablecer', 'plan/respuesta'];
const DAYS = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

let anonClient: SupabaseClient | null = null;
function publicClient(): SupabaseClient | null {
  if (!env.supabaseUrl || !env.supabaseAnonKey) return null;
  anonClient ??= createClient(env.supabaseUrl, env.supabaseAnonKey, { auth: { persistSession: false } });
  return anonClient;
}

// ---------------------------------------------------------------------------
// Datos públicos (con caché corta para no consultar la base en cada visita)
// ---------------------------------------------------------------------------
interface PublicBusiness {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  category: string;
  logo_url: string | null;
  cover_url: string | null;
  gallery_urls: string[] | null;
  phone: string;
  email: string | null;
  address: string;
  google_maps_url: string | null;
  created_at: string;
  services: { id: string; name: string; description: string; price: number; duration_minutes: number; is_active?: boolean }[];
  professionals: {
    name: string;
    is_active: boolean;
    professional_schedules: { branch_id: string; weekday: number; start_time: string; end_time: string }[];
  }[];
  branches: PublicBranch[];
  reviews: { rating: number }[];
}

interface PublicBranch {
  id: string;
  name: string;
  slug: string;
  address: string;
  phone: string | null;
  google_maps_url: string | null;
  cover_url: string | null;
  is_main: boolean;
  is_active: boolean;
}

const cache = new Map<string, { value: unknown; expires: number }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value as T;
  const value = await load();
  cache.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

async function getBusiness(slug: string): Promise<PublicBusiness | null> {
  const client = publicClient();
  if (!client || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return null;
  return cached(`biz:${slug}`, 5 * 60_000, async () => {
    const { data } = await client
      .from('businesses')
      .select(`id, name, slug, description, category, logo_url, cover_url, gallery_urls, phone, email, address, google_maps_url, created_at,
        services(*),
        professionals(name, is_active, professional_schedules(branch_id, weekday, start_time, end_time)),
        branches(id, name, slug, address, phone, google_maps_url, cover_url, is_main, is_active),
        reviews(rating)`)
      .eq('slug', slug)
      .maybeSingle();
    return (data as PublicBusiness | null) ?? null;
  });
}

async function listBusinesses(): Promise<
  (Pick<PublicBusiness, 'name' | 'slug' | 'category' | 'cover_url' | 'description' | 'created_at'> & {
    branches: Pick<PublicBranch, 'slug' | 'is_active'>[];
  })[]
> {
  const client = publicClient();
  if (!client) return [];
  return cached('biz:list', 5 * 60_000, async () => {
    const { data } = await client
      .from('businesses')
      .select('name, slug, category, cover_url, description, created_at, branches(slug, is_active)')
      .order('name')
      .limit(1000);
    return data || [];
  });
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const absolute = (path: string) => `${env.appUrl}${path.startsWith('/') ? path : `/${path}`}`;
const isHttpUrl = (url?: string | null): url is string => Boolean(url && /^https?:\/\//.test(url));
const truncate = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
};
/** JSON seguro dentro de <script>: evita cerrar la etiqueta con "</script>". */
const jsonLd = (data: unknown) =>
  `<script type="application/ld+json" data-seo="ssr">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
const money = (n: number) => `$${Number(n).toFixed(2)}`;

function schemaTypeFor(category: string): string {
  const c = category.toLowerCase();
  if (/barber|peluquer|estétic|estetic|belleza|spa|uñas|pestañas/.test(c)) return 'BeautySalon';
  if (/salud|clínic|clinic|médic|medic|odonto|dental|fisio/.test(c)) return 'MedicalBusiness';
  if (/legal|abogad|notar/.test(c)) return 'LegalService';
  if (/veterin/.test(c)) return 'VeterinaryCare';
  return 'LocalBusiness';
}

/** Horario = unión de los horarios de los profesionales activos (de una sucursal o de todas), agrupado por días iguales. */
function openingHours(pros: PublicBusiness['professionals'], branchId?: string) {
  const byDay = new Map<number, { opens: string; closes: string }>();
  for (const p of pros.filter((x) => x.is_active !== false)) {
    for (const sch of p.professional_schedules || []) {
      if (branchId && sch.branch_id !== branchId) continue;
      const opens = String(sch.start_time).slice(0, 5);
      const closes = String(sch.end_time).slice(0, 5);
      const cur = byDay.get(sch.weekday);
      byDay.set(sch.weekday, cur ? { opens: opens < cur.opens ? opens : cur.opens, closes: closes > cur.closes ? closes : cur.closes } : { opens, closes });
    }
  }
  const groups = new Map<string, string[]>();
  [...byDay.entries()].sort(([a], [b]) => a - b).forEach(([day, h]) => {
    const key = `${h.opens}-${h.closes}`;
    groups.set(key, [...(groups.get(key) || []), DAYS[day]]);
  });
  return [...groups.entries()].map(([key, days]) => {
    const [opens, closes] = key.split('-');
    return { '@type': 'OpeningHoursSpecification', dayOfWeek: days, opens, closes };
  });
}

const activeBranches = (b: PublicBusiness) =>
  [...(b.branches || [])].filter((br) => br.is_active).sort((x, y) => Number(y.is_main) - Number(x.is_main) || x.name.localeCompare(y.name));

// ---------------------------------------------------------------------------
// Construcción del <head> y del contenido inicial por tipo de página
// ---------------------------------------------------------------------------
interface PageSeo {
  status: number;
  title: string;
  description: string;
  canonical: string;
  robots: string;
  image: string;
  imageAlt: string;
  ogType: string;
  structuredData: unknown[];
  body: string;
}

const organization = () => ({
  '@type': 'Organization',
  '@id': `${env.appUrl}/#organization`,
  name: SITE_NAME,
  url: env.appUrl,
  logo: `${env.appUrl}/favicon.svg`,
});

async function homePage(): Promise<PageSeo> {
  const businesses = await listBusinesses();
  return {
    status: 200,
    title: HOME_SEO.title,
    description: HOME_SEO.description,
    canonical: absolute('/'),
    robots: 'index,follow,max-image-preview:large',
    image: DEFAULT_OG_IMAGE,
    imageAlt: 'Reserva citas online con ReservasEC',
    ogType: 'website',
    structuredData: [
      {
        '@context': 'https://schema.org',
        '@graph': [
          organization(),
          { '@type': 'WebSite', '@id': `${env.appUrl}/#website`, url: env.appUrl, name: SITE_NAME, inLanguage: 'es-EC', publisher: { '@id': `${env.appUrl}/#organization` } },
          {
            '@type': 'ItemList',
            name: 'Negocios en ReservasEC',
            itemListElement: businesses.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: absolute(`/${b.slug}`), name: b.name })),
          },
        ],
      },
    ],
    body:
      `<h1>Reserva tu cita en los mejores negocios de Ecuador</h1><p>${escapeHtml(HOME_SEO.description)}</p>` +
      `<ul>${businesses.map((b) => `<li><a href="/${escapeHtml(b.slug)}">${escapeHtml(b.name)}</a> · ${escapeHtml(b.category)}</li>`).join('')}</ul>` +
      '<p><a href="/negocios">¿Tienes un negocio? Recibe reservas online</a></p>',
  };
}

function landingPage(path: string): PageSeo {
  return {
    status: 200,
    title: LANDING_SEO.title,
    description: LANDING_SEO.description,
    canonical: absolute('/negocios'),
    robots: path === '/negocios' ? 'index,follow,max-image-preview:large' : 'noindex,follow',
    image: DEFAULT_OG_IMAGE,
    imageAlt: 'Agenda online para negocios con ReservasEC',
    ogType: 'website',
    structuredData: [
      {
        '@context': 'https://schema.org',
        '@graph': [
          organization(),
          {
            '@type': 'SoftwareApplication',
            name: `${SITE_NAME} para negocios`,
            applicationCategory: 'BusinessApplication',
            operatingSystem: 'Web',
            url: absolute('/negocios'),
            description: LANDING_SEO.description,
            offers: PLANS.map((p) => ({ '@type': 'Offer', name: `Plan ${p.name}`, price: p.price, priceCurrency: 'USD' })),
          },
          {
            '@type': 'FAQPage',
            mainEntity: FAQS.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
          },
        ],
      },
    ],
    body:
      '<h1>Tu agenda llena, sin perseguir clientes por WhatsApp</h1>' +
      `<p>${escapeHtml(LANDING_SEO.description)}</p>` +
      `<h2>Planes</h2><ul>${PLANS.map((p) => `<li>${escapeHtml(p.name)}: $${p.price} ${escapeHtml(p.period)} — ${escapeHtml(p.features.join(', '))}</li>`).join('')}</ul>` +
      `<h2>Preguntas frecuentes</h2>${FAQS.map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`).join('')}`,
  };
}

function businessPage(b: PublicBusiness, branch?: PublicBranch): PageSeo {
  const branches = activeBranches(b);
  const multi = branches.length > 1;
  const main = branch || branches[0];
  const businessUrl = absolute(`/${b.slug}`);
  const url = branch ? absolute(`/${b.slug}/${branch.slug}`) : businessUrl;
  const displayName = branch && multi ? `${b.name} – ${branch.name}` : b.name;
  const address = main?.address || b.address;
  const phone = main?.phone || b.phone;
  const services = (b.services || []).filter((s) => s.is_active !== false).sort((x, y) => Number(x.price) - Number(y.price));
  const prices = services.map((s) => Number(s.price)).filter((p) => p > 0);
  const reviews = b.reviews || [];
  const avg = reviews.length ? reviews.reduce((acc, r) => acc + r.rating, 0) / reviews.length : 0;
  const serviceNames = services.slice(0, 4).map((s) => s.name).join(', ');
  const where = !branch && multi ? `en ${branches.length} sucursales` : `en ${address}`;
  const description = truncate(
    `${b.description || `${b.name}, ${b.category}.`} Reserva online ${serviceNames ? `${serviceNames} ` : ''}${where}.`,
    158,
  );
  const images = [branch?.cover_url, b.cover_url, b.logo_url, ...(b.gallery_urls || [])].filter(isHttpUrl);

  const branchNode = (br: PublicBranch) => ({
    '@type': schemaTypeFor(b.category),
    '@id': `${absolute(`/${b.slug}/${br.slug}`)}#branch`,
    name: `${b.name} – ${br.name}`,
    url: absolute(`/${b.slug}/${br.slug}`),
    telephone: br.phone || b.phone,
    address: { '@type': 'PostalAddress', streetAddress: br.address, addressCountry: 'EC' },
    hasMap: isHttpUrl(br.google_maps_url) ? br.google_maps_url : undefined,
    openingHoursSpecification: openingHours(b.professionals || [], br.id),
  });

  const localBusiness: Record<string, unknown> = {
    '@type': schemaTypeFor(b.category),
    '@id': `${url}#business`,
    name: displayName,
    description: b.description || undefined,
    url,
    image: images.slice(0, 6),
    logo: isHttpUrl(b.logo_url) ? b.logo_url : undefined,
    telephone: phone,
    email: b.email || undefined,
    address: { '@type': 'PostalAddress', streetAddress: address, addressCountry: 'EC' },
    hasMap: isHttpUrl(main?.google_maps_url) ? main?.google_maps_url : isHttpUrl(b.google_maps_url) ? b.google_maps_url : undefined,
    priceRange: prices.length ? `${money(Math.min(...prices))} - ${money(Math.max(...prices))}` : undefined,
    openingHoursSpecification: openingHours(b.professionals || [], main?.id),
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Servicios',
      itemListElement: services.map((s) => ({
        '@type': 'Offer',
        price: Number(s.price).toFixed(2),
        priceCurrency: 'USD',
        itemOffered: { '@type': 'Service', name: s.name, description: s.description || undefined },
      })),
    },
    potentialAction: {
      '@type': 'ReserveAction',
      target: { '@type': 'EntryPoint', urlTemplate: url, actionPlatform: ['http://schema.org/DesktopWebPlatform', 'http://schema.org/MobileWebPlatform'] },
      result: { '@type': 'Reservation', name: `Cita en ${displayName}` },
    },
  };
  // Negocio con varias sucursales: cada una como "department" con su dirección y horario
  if (!branch && multi) localBusiness.department = branches.map(branchNode);
  if (branch && multi) localBusiness.parentOrganization = { '@type': 'Organization', name: b.name, url: businessUrl };
  // Solo se publica la valoración si existen reseñas reales
  if (reviews.length) {
    localBusiness.aggregateRating = { '@type': 'AggregateRating', ratingValue: avg.toFixed(1), reviewCount: reviews.length, bestRating: 5, worstRating: 1 };
  }

  const crumbs = [
    { '@type': 'ListItem', position: 1, name: 'Inicio', item: absolute('/') },
    { '@type': 'ListItem', position: 2, name: b.name, item: businessUrl },
    ...(branch && multi ? [{ '@type': 'ListItem', position: 3, name: branch.name, item: url }] : []),
  ];

  return {
    status: 200,
    title: truncate(`${displayName} · Reserva tu cita online | ${SITE_NAME}`, 70),
    description,
    canonical: branch && !multi ? businessUrl : url,
    robots: 'index,follow,max-image-preview:large',
    image: images[0] || DEFAULT_OG_IMAGE,
    imageAlt: displayName,
    ogType: 'business.business',
    structuredData: [{ '@context': 'https://schema.org', '@graph': [localBusiness, { '@type': 'BreadcrumbList', itemListElement: crumbs }] }],
    body:
      `<h1>${escapeHtml(displayName)}</h1>` +
      `<p>${escapeHtml(b.description || b.category)}</p>` +
      (multi && !branch
        ? `<h2>Sucursales</h2><ul>${branches
            .map((br) => `<li><a href="/${escapeHtml(b.slug)}/${escapeHtml(br.slug)}">${escapeHtml(br.name)}</a> — 📍 ${escapeHtml(br.address)}</li>`)
            .join('')}</ul>`
        : `<p>📍 ${escapeHtml(address)} · 📞 ${escapeHtml(phone)}</p>`) +
      `<h2>Servicios</h2><ul>${services
        .map((s) => `<li><strong>${escapeHtml(s.name)}</strong> — ${money(s.price)} · ${s.duration_minutes} min. ${escapeHtml(s.description || '')}</li>`)
        .join('')}</ul>` +
      `<p><a href="${escapeHtml(url.replace(env.appUrl, '') || '/')}">Reservar cita en ${escapeHtml(displayName)}</a> · <a href="/">Ver más negocios</a></p>`,
  };
}

function legalPage(doc: LegalDocument): PageSeo {
  return {
    status: 200,
    title: `${doc.title} | ${SITE_NAME}`,
    description: doc.description,
    canonical: absolute(doc.path),
    robots: 'index,follow',
    image: DEFAULT_OG_IMAGE,
    imageAlt: SITE_NAME,
    ogType: 'website',
    structuredData: [],
    body:
      `<h1>${escapeHtml(doc.title)}</h1><p>${escapeHtml(doc.intro)}</p>` +
      doc.sections
        .map(
          (s) =>
            `<h2>${escapeHtml(s.title)}</h2>` +
            (s.items ? `<ul>${s.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}</ul>` : '') +
            (s.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join(''),
        )
        .join(''),
  };
}

function privatePage(path: string): PageSeo {
  return {
    status: 200,
    title: SITE_NAME,
    description: HOME_SEO.description,
    canonical: absolute(path),
    robots: 'noindex,nofollow',
    image: DEFAULT_OG_IMAGE,
    imageAlt: SITE_NAME,
    ogType: 'website',
    structuredData: [],
    body: '',
  };
}

function notFoundPage(path: string): PageSeo {
  return {
    ...privatePage(path),
    status: 404,
    title: `Página no encontrada · ${SITE_NAME}`,
    body: '<h1>Página no encontrada</h1><p><a href="/">Volver al catálogo de negocios</a></p>',
  };
}

export async function resolvePageSeo(rawPath: string): Promise<PageSeo> {
  const path = `/${decodeURIComponent(rawPath.split('?')[0]).replace(/^\/+|\/+$/g, '')}`;
  const key = path.slice(1);
  if (key === '' || key === 'catalog') return homePage();
  if (key === 'negocios' || key === 'para-negocios') return landingPage(path);
  if (Object.hasOwn(LEGAL_DOCUMENTS, key)) return legalPage(LEGAL_DOCUMENTS[key]);
  if (PRIVATE_ROUTES.includes(key) || key.startsWith('pago/')) return privatePage(path);
  const segments = key.split('/');
  if (segments.length > 2) return notFoundPage(path);
  const business = await getBusiness(segments[0]);
  if (!business) return notFoundPage(path);
  if (segments.length === 1) return businessPage(business);
  const branch = activeBranches(business).find((br) => br.slug === segments[1]);
  return branch ? businessPage(business, branch) : notFoundPage(path);
}

function headTags(seo: PageSeo): string {
  const t = escapeHtml(seo.title);
  const d = escapeHtml(seo.description);
  const img = escapeHtml(seo.image);
  return [
    `<title>${t}</title>`,
    `<meta name="description" content="${d}" />`,
    `<link rel="canonical" href="${escapeHtml(seo.canonical)}" />`,
    `<meta name="robots" content="${seo.robots}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="es_EC" />`,
    `<meta property="og:type" content="${seo.ogType}" />`,
    `<meta property="og:title" content="${t}" />`,
    `<meta property="og:description" content="${d}" />`,
    `<meta property="og:url" content="${escapeHtml(seo.canonical)}" />`,
    `<meta property="og:image" content="${img}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(seo.imageAlt)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${t}" />`,
    `<meta name="twitter:description" content="${d}" />`,
    `<meta name="twitter:image" content="${img}" />`,
    ...seo.structuredData.map(jsonLd),
  ].join('\n    ');
}

/**
 * Reemplaza el bloque <!--seo:start-->…<!--seo:end--> del index.html y precarga contenido
 * en #root (React lo sustituye al montar). Devuelve el HTML y el código HTTP.
 */
export async function renderPage(template: string, url: string): Promise<{ html: string; status: number }> {
  let seo: PageSeo;
  try {
    seo = await resolvePageSeo(url);
  } catch (err) {
    console.warn('[seo] no se pudo resolver la página:', err);
    return { html: template, status: 200 };
  }
  const prerender = seo.body
    ? `<div id="seo-prerender" style="max-width:860px;margin:0 auto;padding:32px 16px;font-family:system-ui,sans-serif;color:#e2e8f0;line-height:1.6">${seo.body}</div>`
    : '';
  const html = template
    .replace(/<!--seo:start-->[\s\S]*?<!--seo:end-->/, `<!--seo:start-->\n    ${headTags(seo)}\n    <!--seo:end-->`)
    .replace('<div id="root"></div>', `<div id="root">${prerender}</div>`);
  return { html, status: seo.status };
}

// ---------------------------------------------------------------------------
// robots.txt y sitemap.xml
// ---------------------------------------------------------------------------
export function robotsTxt(): string {
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /superadmin',
    'Disallow: /my-appointments',
    'Disallow: /pago/',
    'Disallow: /restablecer',
    'Disallow: /api/',
    '',
    `Sitemap: ${env.appUrl}/sitemap.xml`,
    '',
  ].join('\n');
}

export async function sitemapXml(): Promise<string> {
  const businesses = await listBusinesses();
  const today = new Date().toISOString().slice(0, 10);
  const url = (loc: string, lastmod: string, priority: string, image?: string | null) =>
    `<url><loc>${escapeHtml(loc)}</loc><lastmod>${lastmod}</lastmod><changefreq>weekly</changefreq><priority>${priority}</priority>` +
    (isHttpUrl(image) ? `<image:image><image:loc>${escapeHtml(image)}</image:loc></image:image>` : '') +
    '</url>';
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' +
    [
      url(absolute('/'), today, '1.0'),
      url(absolute('/negocios'), today, '0.9'),
      ...Object.values(LEGAL_DOCUMENTS).map((doc) => url(absolute(doc.path), today, '0.3')),
      ...businesses.flatMap((b) => {
        const lastmod = String(b.created_at).slice(0, 10);
        const branchSlugs = (b.branches || []).filter((br) => br.is_active).map((br) => br.slug);
        return [
          url(absolute(`/${b.slug}`), lastmod, '0.8', b.cover_url),
          ...(branchSlugs.length > 1 ? branchSlugs.map((slug) => url(absolute(`/${b.slug}/${slug}`), lastmod, '0.7')) : []),
        ];
      }),
    ].join('\n') +
    '\n</urlset>\n'
  );
}

/** Rutas públicas de SEO (montadas en la app Express). */
export const seoRouter = Router();
seoRouter.get('/robots.txt', (_req: Request, res: Response) => {
  res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(robotsTxt());
});
seoRouter.get('/sitemap.xml', async (_req: Request, res: Response) => {
  try {
    res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(await sitemapXml());
  } catch (err) {
    console.error('[seo] sitemap:', err);
    res.status(500).type('text/plain').send('Error generando el sitemap');
  }
});
