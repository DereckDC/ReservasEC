-- =====================================================================
-- Pago de planes desde la plataforma (PayPhone de ReservasEC)
--   * subscription_payments: cada intento de pago del plan de un negocio.
--   * apply_subscription_payment: aplica el resultado de forma atómica y,
--     si se aprueba, activa el plan y extiende el periodo pagado.
--   * businesses.subscription_reminder_sent_for: evita repetir el aviso
--     de renovación para el mismo vencimiento.
-- Solo el servidor (service_role) escribe; los administradores leen su historial.
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.subscription_payments (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id              UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  created_by               UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  plan                     TEXT NOT NULL CHECK (plan IN ('esencial', 'profesional', 'premium')),
  cycle                    TEXT NOT NULL CHECK (cycle IN ('monthly', 'annual')),
  extra_professionals      INT  NOT NULL DEFAULT 0 CHECK (extra_professionals BETWEEN 0 AND 50),
  environment              TEXT NOT NULL CHECK (environment IN ('mock', 'test', 'live')),
  client_transaction_id    TEXT NOT NULL UNIQUE,
  provider_payment_id      TEXT,
  provider_transaction_id  BIGINT,
  amount_cents             INT  NOT NULL CHECK (amount_cents > 0),
  amount_with_tax_cents    INT  NOT NULL DEFAULT 0,
  amount_without_tax_cents INT  NOT NULL DEFAULT 0,
  tax_cents                INT  NOT NULL DEFAULT 0,
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'canceled', 'failed')),
  authorization_code       TEXT,
  card_brand               TEXT,
  last_digits              TEXT,
  provider_response        JSONB,
  period_start             TIMESTAMPTZ,
  period_end               TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS subscription_payments_business_idx ON public.subscription_payments (business_id, created_at DESC);

ALTER TABLE public.subscription_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS subscription_payments_select ON public.subscription_payments;
CREATE POLICY subscription_payments_select ON public.subscription_payments
  FOR SELECT TO authenticated
  USING (public.is_business_admin(auth.uid(), business_id) OR public.is_superadmin(auth.uid()));

REVOKE INSERT, UPDATE, DELETE ON public.subscription_payments FROM anon, authenticated;

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS subscription_reminder_sent_for TIMESTAMPTZ;

-- ---------------------------------------------------------------------
-- Aplica el resultado de un pago de plan (idempotente)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_subscription_payment(
  p_client_transaction_id   TEXT,
  p_approved                BOOLEAN,
  p_provider_transaction_id BIGINT DEFAULT NULL,
  p_authorization_code      TEXT DEFAULT NULL,
  p_card_brand              TEXT DEFAULT NULL,
  p_last_digits             TEXT DEFAULT NULL,
  p_response                JSONB DEFAULT NULL
)
RETURNS public.subscription_payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pay   public.subscription_payments%ROWTYPE;
  v_biz   public.businesses%ROWTYPE;
  v_start TIMESTAMPTZ;
  v_end   TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_pay FROM public.subscription_payments
  WHERE client_transaction_id = p_client_transaction_id
  FOR UPDATE;
  IF v_pay.id IS NULL THEN
    RAISE EXCEPTION 'Pago de plan no encontrado';
  END IF;
  -- Ya resuelto: no se vuelve a aplicar
  IF v_pay.status <> 'pending' THEN
    RETURN v_pay;
  END IF;

  IF NOT p_approved THEN
    UPDATE public.subscription_payments
    SET status = 'canceled', provider_transaction_id = p_provider_transaction_id,
        provider_response = p_response, updated_at = NOW()
    WHERE id = v_pay.id
    RETURNING * INTO v_pay;
    RETURN v_pay;
  END IF;

  SELECT * INTO v_biz FROM public.businesses WHERE id = v_pay.business_id FOR UPDATE;

  -- El nuevo periodo empieza:
  --  * al terminar la prueba, si aún está en curso (no pierde días de prueba);
  --  * al terminar el periodo pagado, si renueva el mismo plan antes de vencer;
  --  * hoy, en cualquier otro caso (plan vencido o cambio de plan).
  v_start := NOW();
  IF v_biz.subscription_status = 'trialing' AND v_biz.trial_ends_at > NOW() THEN
    v_start := v_biz.trial_ends_at;
  ELSIF v_biz.subscription_status = 'active' AND v_biz.plan = v_pay.plan
        AND v_biz.current_period_end IS NOT NULL AND v_biz.current_period_end > NOW() THEN
    v_start := v_biz.current_period_end;
  END IF;
  v_end := v_start + CASE WHEN v_pay.cycle = 'annual' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END;

  UPDATE public.businesses
  SET plan = v_pay.plan,
      subscription_status = 'active',
      trial_ends_at = NULL,
      current_period_end = v_end,
      extra_professionals = CASE WHEN v_pay.plan = 'premium' THEN 0 ELSE v_pay.extra_professionals END,
      subscription_reminder_sent_for = NULL
  WHERE id = v_biz.id;

  UPDATE public.subscription_payments
  SET status = 'approved',
      provider_transaction_id = p_provider_transaction_id,
      authorization_code = p_authorization_code,
      card_brand = p_card_brand,
      last_digits = p_last_digits,
      provider_response = p_response,
      period_start = v_start,
      period_end = v_end,
      updated_at = NOW()
  WHERE id = v_pay.id
  RETURNING * INTO v_pay;
  RETURN v_pay;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.apply_subscription_payment(TEXT, BOOLEAN, BIGINT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Planes vencidos: 3 días de gracia tras el fin del periodo pagado
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.expire_overdue_subscriptions()
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count INT;
BEGIN
  UPDATE public.businesses
  SET subscription_status = 'past_due'
  WHERE subscription_status = 'active'
    AND current_period_end IS NOT NULL
    AND current_period_end < NOW() - INTERVAL '3 days';
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.expire_overdue_subscriptions() FROM PUBLIC, anon, authenticated;
