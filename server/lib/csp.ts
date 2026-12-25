import { env } from '../env.js';

/** Política de contenido: solo se ejecuta código propio y solo se conecta a los servicios que usa la app. */
export function contentSecurityPolicy(): string {
  const supabase = env.supabaseUrl;
  const realtime = supabase.replace(/^http/, 'ws');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    // Los negocios pueden enlazar fotos de cualquier sitio
    "img-src 'self' data: blob: https:",
    `connect-src ${["'self'", 'data:', 'blob:', supabase, realtime, 'https://nominatim.openstreetmap.org'].filter(Boolean).join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ].join('; ');
}
