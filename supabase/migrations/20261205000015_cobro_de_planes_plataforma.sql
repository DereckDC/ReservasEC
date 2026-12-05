-- Credenciales PayPhone de la plataforma (ReservasEC) para cobrar los planes a los negocios.
-- Fila única. El token se guarda cifrado (AES-256-GCM con PAYMENT_SECRETS_KEY) por el servidor;
-- sin políticas RLS: solo el servidor (service role) la lee y escribe.
CREATE TABLE IF NOT EXISTS public.platform_payment_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  environment text NOT NULL DEFAULT 'test' CHECK (environment IN ('test', 'live')),
  store_id text,
  token_encrypted text,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.platform_payment_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.platform_payment_settings FROM anon, authenticated;
