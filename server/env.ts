import dotenv from 'dotenv';

dotenv.config();

function normalizeSupabaseUrl(raw: string): string {
  let url = raw.trim();
  url = url.replace(/\/rest\/v1\/?$/, '');
  return url.replace(/\/$/, '');
}

// En producción se ejecuta el bundle dist/server.cjs (npm start) o la función de Vercel
const isProduction =
  process.env.NODE_ENV === 'production' ||
  Boolean(process.env.VERCEL) ||
  /server\.cjs$/.test(process.argv[1] || '');

export const env = {
  isProduction,
  port: Number(process.env.PORT || 3000),
  appUrl: (process.env.APP_URL || 'http://localhost:3000').trim().replace(/\/$/, ''),
  supabaseUrl: normalizeSupabaseUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || ''),
  supabaseAnonKey: (process.env.VITE_SUPABASE_ANON_KEY || '').trim(),
  supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
  /** Clave para cifrar los tokens de PayPhone de cada negocio (mínimo 32 caracteres). */
  paymentSecretsKey: (process.env.PAYMENT_SECRETS_KEY || '').trim(),
  /** Permite el modo "Simulación" de pagos. Por defecto solo fuera de producción. */
  allowMockPayments: process.env.ALLOW_MOCK_PAYMENTS
    ? process.env.ALLOW_MOCK_PAYMENTS === 'true'
    : !isProduction,
  payphoneBaseUrl: (process.env.PAYPHONE_BASE_URL || 'https://pay.payphonetodoesposible.com').replace(/\/$/, ''),
  smtp: {
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 465),
  },
  leadsNotifyEmail: process.env.LEADS_NOTIFY_EMAIL || '',
  /**
   * Cuenta PayPhone de ReservasEC para cobrar los planes a los negocios
   * (distinta de la cuenta de cada negocio, que cobra a sus clientes).
   * PLATFORM_PAYPHONE_ENV: 'test' (pruebas) o 'live' (producción).
   */
  platformPayphone: {
    token: (process.env.PLATFORM_PAYPHONE_TOKEN || '').trim(),
    storeId: (process.env.PLATFORM_PAYPHONE_STORE_ID || '').trim(),
    environment: (process.env.PLATFORM_PAYPHONE_ENV === 'live' ? 'live' : 'test') as 'test' | 'live',
  },
  /** IVA que se suma a los precios de los planes (publicados "+ IVA"). */
  planTaxRate: Number(process.env.PLAN_TAX_RATE || 15),
};

export type Env = typeof env;
