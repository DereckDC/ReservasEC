-- =====================================================================
-- 0004 · FASE 3: PAGOS CON PAYPHONE
-- - Configuración de cobro por servicio (sin pago / abono / pago total)
-- - Credenciales PayPhone por negocio (token cifrado por el servidor, nunca expuesto al navegador)
-- - Tabla de pagos y aplicación atómica del resultado (solo service_role)
-- - book_appointment: reserva transaccional que decide si requiere pago
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Cobro por servicio
-- ---------------------------------------------------------------------
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS payment_mode TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS deposit_percent INT NOT NULL DEFAULT 30;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_payment_mode_check') THEN
    ALTER TABLE public.services ADD CONSTRAINT services_payment_mode_check CHECK (payment_mode IN ('none', 'deposit', 'full'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'services_deposit_percent_check') THEN
    ALTER TABLE public.services ADD CONSTRAINT services_deposit_percent_check CHECK (deposit_percent BETWEEN 1 AND 100);
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. Configuración de pagos por negocio (SIN acceso desde el navegador)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_payment_settings (
  business_id            UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  provider               TEXT NOT NULL DEFAULT 'payphone' CHECK (provider = 'payphone'),
  enabled                BOOLEAN NOT NULL DEFAULT FALSE,
  -- mock = simulación local sin cobro real; test = ambiente PRUEBAS de PayPhone; live = producción
  environment            TEXT NOT NULL DEFAULT 'mock' CHECK (environment IN ('mock', 'test', 'live')),
  store_id               TEXT,
  token_encrypted        TEXT,
  tax_rate               NUMERIC(5,2) NOT NULL DEFAULT 15 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  prices_include_tax     BOOLEAN NOT NULL DEFAULT TRUE,
  payment_window_minutes INT NOT NULL DEFAULT 15 CHECK (payment_window_minutes BETWEEN 5 AND 60),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.business_payment_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.business_payment_settings FROM anon, authenticated;
-- Sin políticas: solo el servidor (service_role) lee/escribe esta tabla.

CREATE OR REPLACE FUNCTION public.business_accepts_online_payments(p_business_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.business_payment_settings s
    WHERE s.business_id = p_business_id
      AND s.enabled
      AND (s.environment = 'mock' OR s.token_encrypted IS NOT NULL)
  );
$$;
GRANT EXECUTE ON FUNCTION public.business_accepts_online_payments(UUID) TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Pagos
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id              UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  appointment_id           UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  client_id                UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  provider                 TEXT NOT NULL DEFAULT 'payphone',
  environment              TEXT NOT NULL CHECK (environment IN ('mock', 'test', 'live')),
  kind                     TEXT NOT NULL CHECK (kind IN ('deposit', 'full')),
  client_transaction_id    TEXT NOT NULL UNIQUE CHECK (char_length(client_transaction_id) <= 50),
  provider_payment_id      TEXT,
  provider_transaction_id  BIGINT,
  amount_cents             INT NOT NULL CHECK (amount_cents > 0),
  amount_with_tax_cents    INT NOT NULL DEFAULT 0,
  amount_without_tax_cents INT NOT NULL DEFAULT 0,
  tax_cents                INT NOT NULL DEFAULT 0,
  currency                 TEXT NOT NULL DEFAULT 'USD',
  status                   TEXT NOT NULL DEFAULT 'created'
                           CHECK (status IN ('created', 'approved', 'canceled', 'failed', 'refunded')),
  authorization_code       TEXT,
  card_brand               TEXT,
  last_digits              TEXT,
  provider_response        JSONB,
  notes                    TEXT,
  approved_at              TIMESTAMPTZ,
  refunded_at              TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payments_business ON public.payments(business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_appointment ON public.payments(appointment_id);
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Pagos visibles para el cliente y el personal" ON public.payments;
CREATE POLICY "Pagos visibles para el cliente y el personal"
  ON public.payments FOR SELECT
  USING (client_id = auth.uid() OR public.is_business_staff(auth.uid(), business_id));
-- Sin políticas de escritura: solo el servidor registra pagos.

DROP TRIGGER IF EXISTS trg_payments_touch ON public.payments;
CREATE TRIGGER trg_payments_touch
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ---------------------------------------------------------------------
-- 4. Reserva transaccional
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.book_appointment(
  p_service_id      UUID,
  p_professional_id UUID,
  p_date            DATE,
  p_start_time      TEXT,
  p_notes           TEXT DEFAULT NULL,
  p_client_id       UUID DEFAULT NULL
)
RETURNS public.appointments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid       UUID := auth.uid();
  v_client    UUID;
  v_srv       public.services%ROWTYPE;
  v_prof      public.professionals%ROWTYPE;
  v_biz       public.businesses%ROWTYPE;
  v_window    INT;
  v_is_staff  BOOLEAN;
  v_start     TIME;
  v_end       TIME;
  v_pay       BOOLEAN := FALSE;
  v_amount    NUMERIC(10,2) := 0;
  v_status    TEXT;
  v_apt       public.appointments%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para reservar';
  END IF;

  SELECT * INTO v_srv FROM public.services WHERE id = p_service_id;
  SELECT * INTO v_prof FROM public.professionals WHERE id = p_professional_id;
  IF v_srv.id IS NULL OR v_prof.id IS NULL OR v_srv.business_id <> v_prof.business_id THEN
    RAISE EXCEPTION 'Servicio o profesional no válido';
  END IF;
  SELECT * INTO v_biz FROM public.businesses WHERE id = v_srv.business_id;

  v_is_staff := public.is_business_staff(v_uid, v_biz.id);
  v_client := COALESCE(p_client_id, v_uid);
  IF v_client <> v_uid AND NOT v_is_staff THEN
    RAISE EXCEPTION 'No autorizado para reservar a nombre de otro cliente';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_client) THEN
    RAISE EXCEPTION 'Cliente no encontrado';
  END IF;

  BEGIN
    v_start := p_start_time::TIME;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Hora inválida: %', p_start_time;
  END;
  IF v_start + make_interval(mins => v_srv.duration_minutes) <= v_start THEN
    RAISE EXCEPTION 'El servicio excede la jornada del día';
  END IF;
  v_end := v_start + make_interval(mins => v_srv.duration_minutes);

  -- Liberar reservas pendientes de pago que ya vencieron
  UPDATE public.appointments
  SET status = 'expired', payment_status = 'failed'
  WHERE professional_id = p_professional_id
    AND status = 'awaiting_payment'
    AND payment_expires_at < NOW();

  -- Clientes: el horario debe estar en la disponibilidad oficial.
  -- Personal (reserva manual): puede agendar fuera de las reglas, pero nunca solapado.
  IF NOT v_is_staff THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.get_available_slots(p_professional_id, p_service_id, p_date) s
      WHERE s.slot_start = to_char(v_start, 'HH24:MI')
    ) THEN
      RAISE EXCEPTION 'El horario seleccionado ya no está disponible. Elige otro.';
    END IF;

    IF v_srv.payment_mode <> 'none' AND v_srv.price > 0
       AND public.business_accepts_online_payments(v_biz.id) THEN
      v_pay := TRUE;
      v_amount := CASE
        WHEN v_srv.payment_mode = 'full' THEN v_srv.price
        ELSE GREATEST(ROUND(v_srv.price * v_srv.deposit_percent / 100.0, 2), 0.01)
      END;
    END IF;
  END IF;

  SELECT payment_window_minutes INTO v_window FROM public.business_payment_settings WHERE business_id = v_biz.id;

  v_status := CASE
    WHEN v_pay THEN 'awaiting_payment'
    WHEN v_is_staff OR v_biz.auto_confirm THEN 'reserved'
    ELSE 'pending'
  END;

  BEGIN
    INSERT INTO public.appointments (
      business_id, client_id, service_id, professional_id, appointment_date, start_time, end_time,
      status, notes, price_at_booking, amount_due, payment_status, payment_expires_at, source
    ) VALUES (
      v_biz.id, v_client, v_srv.id, v_prof.id, p_date, v_start, v_end,
      v_status, NULLIF(TRIM(p_notes), ''), v_srv.price, v_amount,
      CASE WHEN v_pay THEN 'pending' ELSE 'not_required' END,
      CASE WHEN v_pay THEN NOW() + make_interval(mins => COALESCE(v_window, 15)) ELSE NULL END,
      CASE WHEN v_is_staff THEN 'manual' ELSE 'online' END
    )
    RETURNING * INTO v_apt;
  EXCEPTION WHEN exclusion_violation THEN
    RAISE EXCEPTION 'El horario seleccionado ya no está disponible. Elige otro.';
  END;

  RETURN v_apt;
END;
$$;
GRANT EXECUTE ON FUNCTION public.book_appointment(UUID, UUID, DATE, TEXT, TEXT, UUID) TO authenticated;

-- ---------------------------------------------------------------------
-- 5. Aplicar resultado de pago (idempotente, solo servidor)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_payment_result(
  p_client_transaction_id   TEXT,
  p_approved                BOOLEAN,
  p_provider_transaction_id BIGINT DEFAULT NULL,
  p_authorization_code      TEXT DEFAULT NULL,
  p_card_brand              TEXT DEFAULT NULL,
  p_last_digits             TEXT DEFAULT NULL,
  p_response                JSONB DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pay public.payments%ROWTYPE;
BEGIN
  SELECT * INTO v_pay FROM public.payments WHERE client_transaction_id = p_client_transaction_id FOR UPDATE;
  IF v_pay.id IS NULL THEN
    RAISE EXCEPTION 'Pago no encontrado';
  END IF;

  -- Idempotencia: un pago aprobado o reembolsado no vuelve atrás
  IF v_pay.status IN ('approved', 'refunded') THEN
    RETURN v_pay;
  END IF;

  IF p_approved THEN
    UPDATE public.payments SET
      status = 'approved',
      provider_transaction_id = COALESCE(p_provider_transaction_id, provider_transaction_id),
      authorization_code = p_authorization_code,
      card_brand = p_card_brand,
      last_digits = p_last_digits,
      provider_response = p_response,
      approved_at = NOW()
    WHERE id = v_pay.id
    RETURNING * INTO v_pay;

    BEGIN
      UPDATE public.appointments SET
        status = CASE WHEN status IN ('awaiting_payment', 'expired', 'pending') THEN 'reserved' ELSE status END,
        payment_status = CASE v_pay.kind WHEN 'full' THEN 'paid' ELSE 'deposit_paid' END,
        payment_expires_at = NULL
      WHERE id = v_pay.appointment_id;
    EXCEPTION WHEN exclusion_violation THEN
      -- El horario fue tomado por otra persona mientras el pago vencía: queda pagado pero sin cupo
      UPDATE public.payments SET notes = 'Pago aprobado tras vencer la reserva y el horario ya estaba ocupado. Requiere reembolso o reprogramación.'
      WHERE id = v_pay.id RETURNING * INTO v_pay;
      UPDATE public.appointments SET payment_status = CASE v_pay.kind WHEN 'full' THEN 'paid' ELSE 'deposit_paid' END
      WHERE id = v_pay.appointment_id;
    END;
  ELSE
    UPDATE public.payments SET status = 'canceled', provider_response = p_response
    WHERE id = v_pay.id
    RETURNING * INTO v_pay;
  END IF;

  RETURN v_pay;
END;
$$;
REVOKE ALL ON FUNCTION public.apply_payment_result(TEXT, BOOLEAN, BIGINT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.mark_payment_refunded(p_client_transaction_id TEXT)
RETURNS public.payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pay public.payments%ROWTYPE;
BEGIN
  UPDATE public.payments SET status = 'refunded', refunded_at = NOW()
  WHERE client_transaction_id = p_client_transaction_id AND status = 'approved'
  RETURNING * INTO v_pay;
  IF v_pay.id IS NULL THEN
    RAISE EXCEPTION 'Solo se pueden reembolsar pagos aprobados';
  END IF;
  UPDATE public.appointments SET
    payment_status = 'refunded',
    status = CASE WHEN status IN ('pending', 'awaiting_payment', 'reserved') THEN 'cancelled' ELSE status END,
    cancelled_at = CASE WHEN status IN ('pending', 'awaiting_payment', 'reserved') THEN NOW() ELSE cancelled_at END,
    cancel_reason = COALESCE(cancel_reason, 'Pago reembolsado')
  WHERE id = v_pay.appointment_id;
  RETURN v_pay;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_payment_refunded(TEXT) FROM PUBLIC, anon, authenticated;
