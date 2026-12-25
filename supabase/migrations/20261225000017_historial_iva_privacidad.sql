-- =====================================================================
-- ReservasEC 0017: conservar el historial, saldo con IVA, privacidad y recordatorios
--
-- Es compatible con la versión de la web ya publicada: aplícala ANTES de publicar el código nuevo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Quitar un profesional o servicio ya no borra sus citas
-- ---------------------------------------------------------------------
ALTER TABLE public.services ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

-- Última barrera: nadie puede borrar directamente un registro con citas.
-- La excepción es cuando se elimina el negocio completo (la fila del negocio ya no existe).
CREATE OR REPLACE FUNCTION public.handle_before_delete_professional()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.businesses WHERE id = OLD.business_id) THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM public.appointments WHERE professional_id = OLD.id) THEN
    RAISE EXCEPTION 'Este profesional tiene citas registradas y no se puede eliminar. Desactívalo para conservar el historial.';
  END IF;

  IF OLD.user_id IS NOT NULL THEN
    DELETE FROM public.business_members
    WHERE business_id = OLD.business_id AND user_id = OLD.user_id AND role = 'professional';
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_before_delete_service()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.businesses WHERE id = OLD.business_id) THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM public.appointments WHERE service_id = OLD.id) THEN
    RAISE EXCEPTION 'Este servicio tiene citas registradas y no se puede eliminar. Archívalo para conservar el historial.';
  END IF;
  UPDATE public.professionals SET service_ids = array_remove(service_ids, OLD.id) WHERE OLD.id = ANY(service_ids);
  RETURN OLD;
END;
$$;

-- Quitar un profesional: se borra si nunca tuvo citas; si las tuvo, se desactiva y pierde el acceso al panel.
CREATE OR REPLACE FUNCTION public.remove_professional(p_professional_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_prof public.professionals%ROWTYPE;
  v_upcoming INT;
BEGIN
  SELECT * INTO v_prof FROM public.professionals WHERE id = p_professional_id FOR UPDATE;
  IF v_prof.id IS NULL THEN RAISE EXCEPTION 'Profesional no encontrado'; END IF;
  IF auth.uid() IS NULL OR NOT public.is_business_admin(auth.uid(), v_prof.business_id) THEN RAISE EXCEPTION 'No autorizado'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.appointments WHERE professional_id = v_prof.id) THEN
    DELETE FROM public.professionals WHERE id = v_prof.id;
    RETURN 'deleted';
  END IF;

  SELECT COUNT(*) INTO v_upcoming FROM public.appointments
  WHERE professional_id = v_prof.id
    AND (status IN ('pending', 'reserved') OR (status = 'awaiting_payment' AND payment_expires_at > NOW()))
    AND appointment_date >= (NOW() AT TIME ZONE 'America/Guayaquil')::DATE;
  IF v_upcoming > 0 THEN
    RAISE EXCEPTION 'Este profesional tiene % cita(s) próxima(s). Atiéndelas o cancélalas antes de quitarlo.', v_upcoming;
  END IF;

  IF v_prof.user_id IS NOT NULL THEN
    DELETE FROM public.business_members
    WHERE business_id = v_prof.business_id AND user_id = v_prof.user_id AND role = 'professional';
  END IF;
  UPDATE public.professionals SET is_active = FALSE, user_id = NULL WHERE id = v_prof.id;
  RETURN 'archived';
END;
$$;

-- Quitar un servicio: se borra si nunca tuvo citas; si las tuvo, se archiva y deja de poder reservarse.
CREATE OR REPLACE FUNCTION public.remove_service(p_service_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_srv public.services%ROWTYPE;
BEGIN
  SELECT * INTO v_srv FROM public.services WHERE id = p_service_id FOR UPDATE;
  IF v_srv.id IS NULL THEN RAISE EXCEPTION 'Servicio no encontrado'; END IF;
  IF auth.uid() IS NULL OR NOT public.is_business_admin(auth.uid(), v_srv.business_id) THEN RAISE EXCEPTION 'No autorizado'; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.appointments WHERE service_id = v_srv.id) THEN
    DELETE FROM public.services WHERE id = v_srv.id;
    RETURN 'deleted';
  END IF;

  -- Las citas ya agendadas se mantienen; solo se cierra a reservas nuevas (ver branch_services_guard_archived).
  UPDATE public.services SET is_active = FALSE WHERE id = v_srv.id;
  UPDATE public.branch_services SET is_active = FALSE WHERE service_id = v_srv.id;
  RETURN 'archived';
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_service(p_service_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_biz UUID;
BEGIN
  SELECT business_id INTO v_biz FROM public.services WHERE id = p_service_id;
  IF v_biz IS NULL THEN RAISE EXCEPTION 'Servicio no encontrado'; END IF;
  IF auth.uid() IS NULL OR NOT public.is_business_admin(auth.uid(), v_biz) THEN RAISE EXCEPTION 'No autorizado'; END IF;
  UPDATE public.services SET is_active = TRUE WHERE id = p_service_id;
  UPDATE public.branch_services SET is_active = TRUE WHERE service_id = p_service_id;
END;
$$;

-- Un servicio archivado no puede quedar activo en ninguna sucursal (reservar exige branch_services.is_active)
CREATE OR REPLACE FUNCTION public.branch_services_guard_archived()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.is_active AND EXISTS (SELECT 1 FROM public.services s WHERE s.id = NEW.service_id AND NOT s.is_active) THEN
    NEW.is_active := FALSE;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_branch_services_guard_archived ON public.branch_services;
CREATE TRIGGER trg_branch_services_guard_archived BEFORE INSERT OR UPDATE ON public.branch_services
  FOR EACH ROW EXECUTE FUNCTION public.branch_services_guard_archived();

REVOKE EXECUTE ON FUNCTION public.remove_professional(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.remove_service(UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.restore_service(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_professional(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_service(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.restore_service(UUID) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.branch_services_guard_archived() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Saldo correcto cuando los precios no incluyen IVA
--    price_at_booking y amount_due están SIN el IVA añadido; amount_paid es lo cobrado de verdad.
--    tax_rate_added guarda el IVA que se suma a esa cita (0 si el precio ya lo incluye).
-- ---------------------------------------------------------------------
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS tax_rate_added NUMERIC(5,2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.set_appointment_buffer()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT COALESCE(b.buffer_minutes, 0) INTO NEW.buffer_after_minutes FROM public.businesses b WHERE b.id = NEW.business_id;
    NEW.buffer_after_minutes := COALESCE(NEW.buffer_after_minutes, 0);
    -- Solo se añade IVA a las citas que se cobran en línea
    NEW.tax_rate_added := 0;
    IF NEW.payment_status = 'pending' THEN
      SELECT s.tax_rate INTO NEW.tax_rate_added FROM public.business_payment_settings s
      WHERE s.business_id = NEW.business_id AND NOT s.prices_include_tax;
      NEW.tax_rate_added := COALESCE(NEW.tax_rate_added, 0);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Estado del cobro según los pagos aprobados de la cita (el tipo de pago manda, no el monto con IVA)
CREATE OR REPLACE FUNCTION public.appointment_payment_state(p_appointment_id UUID)
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN COUNT(p.id) = 0 THEN 'refunded'
    WHEN bool_or(p.kind IN ('full', 'balance')) THEN 'paid'
    WHEN a.balance_paid_at IS NOT NULL THEN 'paid'
    WHEN COUNT(p.id) * a.amount_due >= COALESCE(a.price_at_booking, 0) THEN 'paid'
    ELSE 'deposit_paid'
  END
  FROM public.appointments a
  LEFT JOIN public.payments p ON p.appointment_id = a.id AND p.status = 'approved'
  WHERE a.id = p_appointment_id
  GROUP BY a.id;
$$;
REVOKE EXECUTE ON FUNCTION public.appointment_payment_state(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.apply_payment_result(
  p_client_transaction_id TEXT, p_approved BOOLEAN, p_provider_transaction_id BIGINT DEFAULT NULL,
  p_authorization_code TEXT DEFAULT NULL, p_card_brand TEXT DEFAULT NULL, p_last_digits TEXT DEFAULT NULL,
  p_response JSONB DEFAULT NULL
)
RETURNS public.payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pay public.payments%ROWTYPE;
  v_apt public.appointments%ROWTYPE;
  v_paid NUMERIC(10,2);
  v_status TEXT;
BEGIN
  SELECT * INTO v_pay FROM public.payments WHERE client_transaction_id = p_client_transaction_id FOR UPDATE;
  IF v_pay.id IS NULL THEN
    RAISE EXCEPTION 'Pago no encontrado';
  END IF;

  IF v_pay.status IN ('approved', 'refunded') THEN
    RETURN v_pay;
  END IF;

  IF NOT p_approved THEN
    UPDATE public.payments SET status = 'canceled', provider_response = p_response
    WHERE id = v_pay.id RETURNING * INTO v_pay;
    RETURN v_pay;
  END IF;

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

  SELECT * INTO v_apt FROM public.appointments WHERE id = v_pay.appointment_id FOR UPDATE;
  v_paid := v_apt.amount_paid + v_pay.amount_cents / 100.0;
  v_status := public.appointment_payment_state(v_pay.appointment_id);

  BEGIN
    UPDATE public.appointments SET
      status = CASE WHEN status IN ('awaiting_payment', 'expired', 'pending') THEN 'reserved' ELSE status END,
      payment_status = v_status,
      amount_paid = v_paid,
      payment_expires_at = NULL,
      balance_paid_at = CASE WHEN v_pay.kind = 'balance' THEN NOW() ELSE balance_paid_at END,
      balance_payment_method = CASE WHEN v_pay.kind = 'balance' THEN 'online' ELSE balance_payment_method END
    WHERE id = v_pay.appointment_id;
  EXCEPTION WHEN exclusion_violation THEN
    UPDATE public.payments SET notes = 'Pago aprobado tras vencer la reserva y el horario ya estaba ocupado. Requiere reembolso o reprogramación.'
    WHERE id = v_pay.id RETURNING * INTO v_pay;
    UPDATE public.appointments SET payment_status = v_status, amount_paid = v_paid
    WHERE id = v_pay.appointment_id;
  END;

  RETURN v_pay;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_balance_paid(p_appointment_id UUID, p_method TEXT DEFAULT 'cash')
RETURNS public.appointments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_apt public.appointments%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión'; END IF;
  IF p_method NOT IN ('cash', 'transfer', 'card') THEN RAISE EXCEPTION 'Forma de pago inválida'; END IF;

  SELECT * INTO v_apt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF v_apt.id IS NULL THEN RAISE EXCEPTION 'Cita no encontrada'; END IF;
  IF NOT public.can_access_appointment(v_uid, v_apt.business_id, v_apt.branch_id, v_apt.professional_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF v_apt.payment_status <> 'deposit_paid' THEN
    RAISE EXCEPTION 'Esta cita no tiene saldo pendiente';
  END IF;
  IF v_apt.status IN ('cancelled', 'expired') THEN
    RAISE EXCEPTION 'La cita está cancelada';
  END IF;

  UPDATE public.appointments SET
    payment_status = 'paid',
    amount_paid = amount_paid + GREATEST(ROUND((price_at_booking - amount_due) * (1 + tax_rate_added / 100.0), 2), 0),
    balance_paid_at = NOW(),
    balance_payment_method = p_method,
    balance_marked_by = v_uid
  WHERE id = p_appointment_id
  RETURNING * INTO v_apt;
  RETURN v_apt;
END;
$$;

-- Reembolsar uno de dos pagos ya no marca toda la cita como reembolsada ni la cancela
CREATE OR REPLACE FUNCTION public.mark_payment_refunded(p_client_transaction_id TEXT)
RETURNS public.payments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_pay public.payments%ROWTYPE;
  v_state TEXT;
BEGIN
  UPDATE public.payments SET status = 'refunded', refunded_at = NOW()
  WHERE client_transaction_id = p_client_transaction_id AND status = 'approved'
  RETURNING * INTO v_pay;
  IF v_pay.id IS NULL THEN
    RAISE EXCEPTION 'Solo se pueden reembolsar pagos aprobados';
  END IF;

  IF v_pay.kind = 'balance' THEN
    UPDATE public.appointments SET balance_paid_at = NULL, balance_payment_method = NULL, balance_marked_by = NULL
    WHERE id = v_pay.appointment_id;
  END IF;
  v_state := public.appointment_payment_state(v_pay.appointment_id);

  UPDATE public.appointments SET
    payment_status = v_state,
    amount_paid = GREATEST(amount_paid - v_pay.amount_cents / 100.0, 0),
    status = CASE WHEN v_state = 'refunded' AND status IN ('pending', 'awaiting_payment', 'reserved') THEN 'cancelled' ELSE status END,
    cancelled_at = CASE WHEN v_state = 'refunded' AND status IN ('pending', 'awaiting_payment', 'reserved') THEN NOW() ELSE cancelled_at END,
    cancel_reason = CASE WHEN v_state = 'refunded' THEN COALESCE(cancel_reason, 'Pago reembolsado') ELSE cancel_reason END
  WHERE id = v_pay.appointment_id;
  RETURN v_pay;
END;
$$;

-- ---------------------------------------------------------------------
-- 3. Fichas clínicas: solo el paciente, los administradores y quien lo atiende
-- ---------------------------------------------------------------------
-- Las reservas manuales de personas sin cuenta quedan a nombre de quien las creó (alguien del equipo).
-- En ese caso solo cuenta la cita exacta de la ficha, para no mezclar pacientes distintos.
CREATE OR REPLACE FUNCTION public.can_access_client_history(p_uid UUID, p_business UUID, p_client UUID, p_appointment UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_business_admin(p_uid, p_business) OR (
    public.is_business_staff(p_uid, p_business) AND EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.business_id = p_business AND a.client_id = p_client
        AND (a.id = p_appointment OR NOT EXISTS (
          SELECT 1 FROM public.business_members m WHERE m.user_id = p_client AND m.business_id = p_business
        ))
        AND public.can_access_appointment(p_uid, a.business_id, a.branch_id, a.professional_id)
    )
  );
$$;
REVOKE EXECUTE ON FUNCTION public.can_access_client_history(UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_client_history(UUID, UUID, UUID, UUID) TO authenticated;

DROP POLICY IF EXISTS "Clientes y personal autorizado pueden ver historiales" ON public.client_histories;
DROP POLICY IF EXISTS "Personal autorizado puede agregar historiales" ON public.client_histories;
DROP POLICY IF EXISTS "Personal autorizado puede actualizar historiales" ON public.client_histories;
DROP POLICY IF EXISTS "Personal autorizado puede eliminar historiales" ON public.client_histories;
DROP POLICY IF EXISTS "Paciente y quien lo atiende ven la ficha" ON public.client_histories;
DROP POLICY IF EXISTS "Quien atiende agrega la ficha" ON public.client_histories;
DROP POLICY IF EXISTS "Quien atiende corrige la ficha" ON public.client_histories;
DROP POLICY IF EXISTS "Solo administradores eliminan fichas" ON public.client_histories;

CREATE POLICY "Paciente y quien lo atiende ven la ficha" ON public.client_histories
  FOR SELECT TO authenticated
  USING ((auth.uid() = client_id AND NOT public.is_business_staff(auth.uid(), business_id))
    OR public.can_access_client_history(auth.uid(), business_id, client_id, appointment_id));
CREATE POLICY "Quien atiende agrega la ficha" ON public.client_histories
  FOR INSERT TO authenticated
  WITH CHECK (public.can_access_client_history(auth.uid(), business_id, client_id, appointment_id));
CREATE POLICY "Quien atiende corrige la ficha" ON public.client_histories
  FOR UPDATE TO authenticated
  USING (public.can_access_client_history(auth.uid(), business_id, client_id, appointment_id))
  WITH CHECK (public.can_access_client_history(auth.uid(), business_id, client_id, appointment_id));
CREATE POLICY "Solo administradores eliminan fichas" ON public.client_histories
  FOR DELETE TO authenticated
  USING (public.is_business_admin(auth.uid(), business_id));

-- Registro de cambios (quién y cuándo, sin copiar el contenido clínico)
CREATE TABLE IF NOT EXISTS public.client_history_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  history_id UUID NOT NULL,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_client_history_log_business ON public.client_history_log (business_id, created_at DESC);
ALTER TABLE public.client_history_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_history_log FROM anon, authenticated;
GRANT SELECT ON public.client_history_log TO authenticated;
DROP POLICY IF EXISTS "Administradores ven el registro de fichas" ON public.client_history_log;
CREATE POLICY "Administradores ven el registro de fichas" ON public.client_history_log
  FOR SELECT TO authenticated USING (public.is_business_admin(auth.uid(), business_id));

CREATE OR REPLACE FUNCTION public.log_client_history_change()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_id UUID := COALESCE(NEW.id, OLD.id);
  v_biz UUID := COALESCE(NEW.business_id, OLD.business_id);
BEGIN
  -- Al eliminar el negocio completo ya no hay dónde registrar
  IF EXISTS (SELECT 1 FROM public.businesses WHERE id = v_biz) THEN
    INSERT INTO public.client_history_log (history_id, business_id, action, user_id) VALUES (v_id, v_biz, TG_OP, auth.uid());
  END IF;
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.log_client_history_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_client_histories_log ON public.client_histories;
CREATE TRIGGER trg_client_histories_log AFTER INSERT OR UPDATE OR DELETE ON public.client_histories
  FOR EACH ROW EXECUTE FUNCTION public.log_client_history_change();

-- ---------------------------------------------------------------------
-- 4. El correo de los profesionales deja de ser público
--    Se guarda aparte; la columna professionals.email queda siempre vacía.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.professional_contacts (
  professional_id UUID PRIMARY KEY REFERENCES public.professionals(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  email TEXT NOT NULL
);
ALTER TABLE public.professional_contacts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.professional_contacts FROM anon, authenticated;
GRANT SELECT ON public.professional_contacts TO authenticated;
DROP POLICY IF EXISTS "El personal ve los correos de su equipo" ON public.professional_contacts;
CREATE POLICY "El personal ve los correos de su equipo" ON public.professional_contacts
  FOR SELECT TO authenticated USING (public.is_business_staff(auth.uid(), business_id));

INSERT INTO public.professional_contacts (professional_id, business_id, email)
SELECT id, business_id, TRIM(email) FROM public.professionals WHERE NULLIF(TRIM(email), '') IS NOT NULL
ON CONFLICT (professional_id) DO NOTHING;

-- NULL = sin cambios; texto vacío = quitar el correo
CREATE OR REPLACE FUNCTION public.professionals_store_email()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.email IS NOT NULL THEN
    IF TRIM(NEW.email) = '' THEN
      DELETE FROM public.professional_contacts WHERE professional_id = NEW.id;
    ELSE
      INSERT INTO public.professional_contacts (professional_id, business_id, email)
      VALUES (NEW.id, NEW.business_id, TRIM(NEW.email))
      ON CONFLICT (professional_id) DO UPDATE SET email = EXCLUDED.email, business_id = EXCLUDED.business_id;
    END IF;
    NEW.email := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.professionals_store_email() FROM PUBLIC, anon, authenticated;
UPDATE public.professionals SET email = NULL WHERE email IS NOT NULL;
DROP TRIGGER IF EXISTS trg_professionals_store_email ON public.professionals;
CREATE TRIGGER trg_professionals_store_email BEFORE INSERT OR UPDATE OF email ON public.professionals
  FOR EACH ROW EXECUTE FUNCTION public.professionals_store_email();

-- Buscar una cuenta por correo: el teléfono solo se muestra si ya es cliente o parte del equipo
CREATE OR REPLACE FUNCTION public.find_profile_by_email(p_business_id UUID, p_email TEXT)
RETURNS TABLE (id UUID, email TEXT, full_name TEXT, phone TEXT, role TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  RETURN QUERY
    SELECT p.id, p.email::TEXT, p.full_name::TEXT,
      CASE WHEN EXISTS (SELECT 1 FROM public.appointments a WHERE a.client_id = p.id AND a.business_id = p_business_id)
             OR EXISTS (SELECT 1 FROM public.business_members m WHERE m.user_id = p.id AND m.business_id = p_business_id)
           THEN p.phone::TEXT END,
      p.role::TEXT
    FROM public.profiles p
    WHERE lower(p.email) = lower(TRIM(p_email))
    LIMIT 1;
END;
$$;

-- ---------------------------------------------------------------------
-- 5. Recordatorios de citas y rutas reservadas
-- ---------------------------------------------------------------------
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS reminder_sent_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_appointments_reminder ON public.appointments (appointment_date)
  WHERE reminder_sent_at IS NULL AND status IN ('pending', 'reserved');

ALTER TABLE public.businesses DROP CONSTRAINT IF EXISTS businesses_slug_format;
ALTER TABLE public.businesses ADD CONSTRAINT businesses_slug_format CHECK (
  slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  AND slug NOT IN ('admin', 'superadmin', 'my-appointments', 'negocios', 'para-negocios', 'pago', 'plan',
                   'api', 'catalog', 'login', 'registro', 'assets', 'static', 'mis-citas', 'onboarding',
                   'privacidad', 'terminos', 'restablecer')
);

-- ---------------------------------------------------------------------
-- 6. Funciones internas que no deben poder llamarse desde la web
-- ---------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.set_appointment_buffer() FROM PUBLIC, anon, authenticated;
DO $$ BEGIN
  IF to_regprocedure('public.rls_auto_enable()') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
