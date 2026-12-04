-- =====================================================================
-- Margen de preparación entre citas del mismo profesional
--   * businesses.buffer_minutes: minutos libres tras cada cita (0–60, 15 por defecto).
--   * appointments.buffer_after_minutes: el margen vigente al reservar; el rango
--     "slot" lo incluye, así la restricción de no solapamiento lo respeta también
--     con reservas simultáneas.
--   * get_available_slots: además de la cuadrícula, ofrece el primer horario libre
--     tras cada cita (fin + margen), p. ej. 08:00 (60 min) + 15 → 09:15.
-- =====================================================================

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS buffer_minutes INT NOT NULL DEFAULT 15;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_buffer_minutes_check') THEN
    ALTER TABLE public.businesses ADD CONSTRAINT businesses_buffer_minutes_check CHECK (buffer_minutes BETWEEN 0 AND 60);
  END IF;
END $$;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS buffer_after_minutes INT NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_buffer_after_check') THEN
    ALTER TABLE public.appointments ADD CONSTRAINT appointments_buffer_after_check CHECK (buffer_after_minutes BETWEEN 0 AND 60);
  END IF;
END $$;

-- El rango ocupado incluye el margen posterior
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_no_overlap;
ALTER TABLE public.appointments DROP COLUMN IF EXISTS slot;
ALTER TABLE public.appointments
  ADD COLUMN slot TSRANGE GENERATED ALWAYS AS (
    tsrange(
      appointment_date + start_time,
      appointment_date + end_time + make_interval(mins => buffer_after_minutes),
      '[)'
    )
  ) STORED;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (professional_id WITH =, slot WITH &&)
  WHERE (status IN ('pending', 'awaiting_payment', 'reserved', 'attended'));

-- Las citas que se creen guardan el margen vigente del negocio
CREATE OR REPLACE FUNCTION public.set_appointment_buffer()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT COALESCE(b.buffer_minutes, 0) INTO NEW.buffer_after_minutes FROM public.businesses b WHERE b.id = NEW.business_id;
    NEW.buffer_after_minutes := COALESCE(NEW.buffer_after_minutes, 0);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_buffer ON public.appointments;
CREATE TRIGGER trg_appointments_buffer
  BEFORE INSERT ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.set_appointment_buffer();

-- ---------------------------------------------------------------------
-- Disponibilidad con margen
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_available_slots(p_professional_id UUID, p_service_id UUID, p_date DATE, p_branch_id UUID)
RETURNS TABLE (slot_start TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prof   public.professionals%ROWTYPE;
  v_srv    public.services%ROWTYPE;
  v_branch public.branches%ROWTYPE;
  v_biz    public.businesses%ROWTYPE;
  v_sch    public.professional_schedules%ROWTYPE;
  v_now    TIMESTAMP;
  v_dur    INTERVAL;
  v_buf    INTERVAL;
  v_step   INTERVAL;
  v_day_start TIMESTAMP;
  v_day_end   TIMESTAMP;
  v_t      TIMESTAMP;
BEGIN
  SELECT * INTO v_prof FROM public.professionals WHERE id = p_professional_id;
  SELECT * INTO v_srv FROM public.services WHERE id = p_service_id;
  SELECT * INTO v_branch FROM public.branches WHERE id = p_branch_id;
  IF v_prof.id IS NULL OR v_srv.id IS NULL OR v_branch.id IS NULL
     OR v_prof.business_id <> v_srv.business_id OR v_branch.business_id <> v_prof.business_id THEN
    RETURN;
  END IF;
  IF NOT v_prof.is_active OR NOT v_branch.is_active OR NOT (p_service_id = ANY (v_prof.service_ids)) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branch_services bs WHERE bs.branch_id = p_branch_id AND bs.service_id = p_service_id AND bs.is_active) THEN
    RETURN;
  END IF;
  IF NOT public.business_is_operational(v_prof.business_id) THEN RETURN; END IF;

  SELECT * INTO v_biz FROM public.businesses WHERE id = v_prof.business_id;
  SELECT * INTO v_sch FROM public.professional_schedules
  WHERE professional_id = p_professional_id AND branch_id = p_branch_id AND weekday = EXTRACT(ISODOW FROM p_date)::INT;
  IF v_sch.id IS NULL THEN RETURN; END IF;

  IF EXISTS (
    SELECT 1 FROM public.business_closures c
    WHERE c.business_id = v_biz.id AND c.closure_date = p_date
      AND (c.branch_id IS NULL OR c.branch_id = p_branch_id)
      AND (c.professional_id IS NULL OR c.professional_id = v_prof.id)
  ) THEN
    RETURN;
  END IF;

  v_now := (NOW() AT TIME ZONE v_branch.timezone);
  IF p_date < v_now::DATE OR p_date > v_now::DATE + v_biz.max_advance_days THEN RETURN; END IF;

  v_dur  := make_interval(mins => v_srv.duration_minutes);
  v_buf  := make_interval(mins => COALESCE(v_biz.buffer_minutes, 0));
  v_step := make_interval(mins => COALESCE(v_biz.slot_interval_minutes, v_srv.duration_minutes));
  v_day_start := p_date + v_sch.start_time;
  v_day_end   := p_date + v_sch.end_time;

  -- Candidatos: la cuadrícula del día + el primer momento libre tras cada cita y tras el descanso
  FOR v_t IN
    SELECT DISTINCT c.t FROM (
      SELECT g AS t FROM generate_series(v_day_start, v_day_end, v_step) g
      UNION
      SELECT a.appointment_date + a.end_time + GREATEST(v_buf, make_interval(mins => a.buffer_after_minutes))
      FROM public.appointments a
      WHERE a.professional_id = v_prof.id
        AND a.appointment_date = p_date
        AND a.status IN ('pending', 'awaiting_payment', 'reserved', 'attended')
        AND NOT (a.status = 'awaiting_payment' AND a.payment_expires_at < NOW())
      UNION
      SELECT p_date + v_sch.break_end WHERE v_sch.break_end IS NOT NULL
    ) c
    ORDER BY c.t
  LOOP
    CONTINUE WHEN v_t < v_day_start OR v_t + v_dur > v_day_end;
    CONTINUE WHEN v_t < v_now + make_interval(mins => v_biz.min_advance_minutes);
    -- El servicio no puede cruzar el descanso
    CONTINUE WHEN v_sch.break_start IS NOT NULL AND v_sch.break_end IS NOT NULL
      AND tsrange(v_t, v_t + v_dur, '[)') && tsrange(p_date + v_sch.break_start, p_date + v_sch.break_end, '[)');
    -- Ni chocar con otra cita (en ninguna sucursal) contando el margen antes y después
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.professional_id = v_prof.id
        AND a.appointment_date = p_date
        AND a.status IN ('pending', 'awaiting_payment', 'reserved', 'attended')
        AND NOT (a.status = 'awaiting_payment' AND a.payment_expires_at < NOW())
        AND tsrange(
              a.appointment_date + a.start_time,
              a.appointment_date + a.end_time + GREATEST(v_buf, make_interval(mins => a.buffer_after_minutes)),
              '[)'
            ) && tsrange(v_t, v_t + v_dur + v_buf, '[)')
    );
    slot_start := to_char(v_t, 'HH24:MI');
    RETURN NEXT;
  END LOOP;
END;
$$;
GRANT EXECUTE ON FUNCTION public.get_available_slots(UUID, UUID, DATE, UUID) TO anon, authenticated;
