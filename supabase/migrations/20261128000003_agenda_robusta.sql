-- =====================================================================
-- 0003 · FASE 2: AGENDAMIENTO ROBUSTO
-- - Horas como TIME, estados normalizados, precio congelado al reservar
-- - Restricción de exclusión: imposible la doble reserva del mismo profesional
-- - Reglas de agenda por negocio (zona horaria, anticipación, intervalos, descansos, feriados)
-- - RPC get_available_slots / cancel_appointment
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

-- ---------------------------------------------------------------------
-- 1. Reglas de agenda por negocio
-- ---------------------------------------------------------------------
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS slot_interval_minutes INT,
  ADD COLUMN IF NOT EXISTS min_advance_minutes INT NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS max_advance_days INT NOT NULL DEFAULT 60,
  ADD COLUMN IF NOT EXISTS cancellation_hours INT NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS auto_confirm BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_schedule_rules_check') THEN
    ALTER TABLE public.businesses ADD CONSTRAINT businesses_schedule_rules_check CHECK (
      (slot_interval_minutes IS NULL OR slot_interval_minutes BETWEEN 5 AND 240)
      AND min_advance_minutes BETWEEN 0 AND 10080
      AND max_advance_days BETWEEN 1 AND 365
      AND cancellation_hours BETWEEN 0 AND 168
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 2. Profesionales: horas TIME, descanso y estado
-- ---------------------------------------------------------------------
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'professionals' AND column_name = 'work_start_time') <> 'time without time zone' THEN
    ALTER TABLE public.professionals ALTER COLUMN work_start_time DROP DEFAULT;
    ALTER TABLE public.professionals ALTER COLUMN work_end_time DROP DEFAULT;
    ALTER TABLE public.professionals
      ALTER COLUMN work_start_time TYPE TIME USING work_start_time::TIME,
      ALTER COLUMN work_end_time   TYPE TIME USING work_end_time::TIME;
    ALTER TABLE public.professionals ALTER COLUMN work_start_time SET DEFAULT '09:00';
    ALTER TABLE public.professionals ALTER COLUMN work_end_time SET DEFAULT '18:00';
  END IF;
END $$;

ALTER TABLE public.professionals
  ADD COLUMN IF NOT EXISTS break_start TIME,
  ADD COLUMN IF NOT EXISTS break_end TIME,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'professionals_hours_check') THEN
    ALTER TABLE public.professionals ADD CONSTRAINT professionals_hours_check CHECK (
      work_end_time > work_start_time
      AND ((break_start IS NULL AND break_end IS NULL) OR (break_end > break_start))
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. Citas: estados, horas TIME, campos de pago y rango para exclusión
-- ---------------------------------------------------------------------
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_status_check;
UPDATE public.appointments SET status = 'reserved' WHERE status = 'confirmed';
UPDATE public.appointments SET status = 'attended' WHERE status = 'completed';
ALTER TABLE public.appointments ADD CONSTRAINT appointments_status_check CHECK (
  status IN ('pending', 'awaiting_payment', 'reserved', 'attended', 'cancelled', 'no_show', 'expired')
);

DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'appointments' AND column_name = 'start_time') <> 'time without time zone' THEN
    ALTER TABLE public.appointments
      ALTER COLUMN start_time TYPE TIME USING start_time::TIME,
      ALTER COLUMN end_time   TYPE TIME USING end_time::TIME;
  END IF;
END $$;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS price_at_booking NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS amount_due NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'not_required',
  ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_payment_status_check') THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_payment_status_check CHECK (
      payment_status IN ('not_required', 'pending', 'deposit_paid', 'paid', 'refunded', 'failed')
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_source_check') THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_source_check CHECK (source IN ('online', 'manual'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_time_order_check') THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_time_order_check CHECK (end_time > start_time);
  END IF;
END $$;

UPDATE public.appointments a SET price_at_booking = s.price
FROM public.services s
WHERE s.id = a.service_id AND a.price_at_booking IS NULL;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS slot TSRANGE
  GENERATED ALWAYS AS (tsrange(appointment_date + start_time, appointment_date + end_time, '[)')) STORED;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_no_overlap') THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_no_overlap
      EXCLUDE USING gist (professional_id WITH =, slot WITH &&)
      WHERE (status IN ('pending', 'awaiting_payment', 'reserved', 'attended'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_appointments_professional_date ON public.appointments(professional_id, appointment_date);
CREATE INDEX IF NOT EXISTS idx_appointments_business_date ON public.appointments(business_id, appointment_date);

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_touch ON public.appointments;
CREATE TRIGGER trg_appointments_touch
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Los clientes ya no insertan ni modifican citas directamente: usan las RPC
-- (book_appointment / cancel_appointment). Así no pueden saltarse el pago ni la disponibilidad.
DROP POLICY IF EXISTS "Clientes y personal pueden insertar citas" ON public.appointments;
DROP POLICY IF EXISTS "Solo personal inserta citas directamente" ON public.appointments;
CREATE POLICY "Solo personal inserta citas directamente"
  ON public.appointments FOR INSERT
  WITH CHECK (public.is_business_staff(auth.uid(), business_id));

DROP POLICY IF EXISTS "Clientes y personal pueden actualizar citas" ON public.appointments;
DROP POLICY IF EXISTS "Solo personal actualiza citas" ON public.appointments;
CREATE POLICY "Solo personal actualiza citas"
  ON public.appointments FOR UPDATE
  USING (public.is_business_staff(auth.uid(), business_id))
  WITH CHECK (public.is_business_staff(auth.uid(), business_id));

-- ---------------------------------------------------------------------
-- 4. Días cerrados / feriados (de todo el negocio o de un profesional)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_closures (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id     UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  professional_id UUID REFERENCES public.professionals(id) ON DELETE CASCADE,
  closure_date    DATE NOT NULL,
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_business_closures_lookup ON public.business_closures(business_id, closure_date);
ALTER TABLE public.business_closures ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Cierres visibles para el personal" ON public.business_closures;
CREATE POLICY "Cierres visibles para el personal"
  ON public.business_closures FOR SELECT
  USING (public.is_business_staff(auth.uid(), business_id));

DROP POLICY IF EXISTS "Cierres gestionados por administradores" ON public.business_closures;
CREATE POLICY "Cierres gestionados por administradores"
  ON public.business_closures FOR ALL
  USING (public.is_business_admin(auth.uid(), business_id))
  WITH CHECK (public.is_business_admin(auth.uid(), business_id));

-- ---------------------------------------------------------------------
-- 5. Disponibilidad calculada en el servidor (ve TODAS las citas, no solo las del cliente)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_available_slots(p_professional_id UUID, p_service_id UUID, p_date DATE)
RETURNS TABLE (slot_start TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prof public.professionals%ROWTYPE;
  v_srv  public.services%ROWTYPE;
  v_biz  public.businesses%ROWTYPE;
  v_now  TIMESTAMP;
  v_dur  INTERVAL;
  v_step INTERVAL;
  v_t    TIMESTAMP;
  v_end  TIMESTAMP;
BEGIN
  SELECT * INTO v_prof FROM public.professionals WHERE id = p_professional_id;
  SELECT * INTO v_srv  FROM public.services WHERE id = p_service_id;
  IF v_prof.id IS NULL OR v_srv.id IS NULL OR v_prof.business_id <> v_srv.business_id THEN
    RETURN;
  END IF;
  IF NOT v_prof.is_active OR NOT (p_service_id = ANY (v_prof.service_ids)) THEN
    RETURN;
  END IF;

  SELECT * INTO v_biz FROM public.businesses WHERE id = v_prof.business_id;
  IF v_biz.status <> 'active' THEN
    RETURN;
  END IF;

  IF NOT (EXTRACT(ISODOW FROM p_date)::INT = ANY (v_prof.work_days)) THEN
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.business_closures c
    WHERE c.business_id = v_biz.id AND c.closure_date = p_date
      AND (c.professional_id IS NULL OR c.professional_id = v_prof.id)
  ) THEN
    RETURN;
  END IF;

  v_now := (NOW() AT TIME ZONE v_biz.timezone);
  IF p_date < v_now::DATE OR p_date > v_now::DATE + v_biz.max_advance_days THEN
    RETURN;
  END IF;

  v_dur  := make_interval(mins => v_srv.duration_minutes);
  v_step := make_interval(mins => COALESCE(v_biz.slot_interval_minutes, v_srv.duration_minutes));
  v_t    := p_date + v_prof.work_start_time;
  v_end  := p_date + v_prof.work_end_time;

  WHILE v_t + v_dur <= v_end LOOP
    IF v_t >= v_now + make_interval(mins => v_biz.min_advance_minutes)
       AND NOT (
         v_prof.break_start IS NOT NULL AND v_prof.break_end IS NOT NULL
         AND tsrange(v_t, v_t + v_dur, '[)') && tsrange(p_date + v_prof.break_start, p_date + v_prof.break_end, '[)')
       )
       AND NOT EXISTS (
         SELECT 1 FROM public.appointments a
         WHERE a.professional_id = v_prof.id
           AND a.appointment_date = p_date
           AND a.status IN ('pending', 'awaiting_payment', 'reserved', 'attended')
           AND NOT (a.status = 'awaiting_payment' AND a.payment_expires_at < NOW())
           AND a.slot && tsrange(v_t, v_t + v_dur, '[)')
       )
    THEN
      slot_start := to_char(v_t, 'HH24:MI');
      RETURN NEXT;
    END IF;
    v_t := v_t + v_step;
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_available_slots(UUID, UUID, DATE) TO anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. Cancelación con política de anticipación
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.cancel_appointment(p_appointment_id UUID, p_reason TEXT DEFAULT NULL)
RETURNS public.appointments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_apt public.appointments%ROWTYPE;
  v_biz public.businesses%ROWTYPE;
  v_is_staff BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión';
  END IF;

  SELECT * INTO v_apt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF v_apt.id IS NULL THEN
    RAISE EXCEPTION 'Cita no encontrada';
  END IF;

  v_is_staff := public.is_business_staff(v_uid, v_apt.business_id);
  IF v_apt.client_id <> v_uid AND NOT v_is_staff THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  IF v_apt.status NOT IN ('pending', 'awaiting_payment', 'reserved') THEN
    RAISE EXCEPTION 'La cita no se puede cancelar en su estado actual';
  END IF;

  IF NOT v_is_staff AND v_apt.status <> 'awaiting_payment' THEN
    SELECT * INTO v_biz FROM public.businesses WHERE id = v_apt.business_id;
    IF (v_apt.appointment_date + v_apt.start_time) - (NOW() AT TIME ZONE v_biz.timezone)
       < make_interval(hours => v_biz.cancellation_hours) THEN
      RAISE EXCEPTION 'Solo puedes cancelar con al menos % horas de anticipación. Contacta al negocio.', v_biz.cancellation_hours;
    END IF;
  END IF;

  UPDATE public.appointments
  SET status = 'cancelled',
      cancelled_at = NOW(),
      cancel_reason = NULLIF(TRIM(p_reason), ''),
      payment_status = CASE WHEN payment_status = 'pending' THEN 'failed' ELSE payment_status END
  WHERE id = p_appointment_id
  RETURNING * INTO v_apt;

  RETURN v_apt;
END;
$$;
GRANT EXECUTE ON FUNCTION public.cancel_appointment(UUID, TEXT) TO authenticated;
