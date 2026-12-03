-- =====================================================================
-- 0009 · MULTI-SUCURSAL, PLANES Y PRUEBA DE 15 DÍAS
-- - Sucursales por negocio (cada una = establecimiento SRI con su secuencial)
-- - Catálogo común de servicios con activación y precio por sucursal
-- - Horarios de profesionales por sucursal y día (pueden trabajar en una o varias)
-- - Rol "branch_admin" (administrador de una sucursal)
-- - Planes Esencial ($25) / Profesional ($39) / Premium ($65) con límites
-- - Prueba gratuita de 15 días con acceso Profesional
-- Idempotente en lo posible; no elimina datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Planes y suscripción del negocio
-- ---------------------------------------------------------------------
ALTER TABLE public.businesses DROP CONSTRAINT IF EXISTS businesses_plan_check;
UPDATE public.businesses SET plan = 'esencial' WHERE plan = 'free';
UPDATE public.businesses SET plan = 'profesional' WHERE plan = 'pro';
ALTER TABLE public.businesses ALTER COLUMN plan SET DEFAULT 'profesional';
ALTER TABLE public.businesses ADD CONSTRAINT businesses_plan_check CHECK (plan IN ('esencial', 'profesional', 'premium'));

ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'trialing',
  ADD COLUMN IF NOT EXISTS trial_ends_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '15 days'),
  ADD COLUMN IF NOT EXISTS current_period_end TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS max_branches_override INT,
  ADD COLUMN IF NOT EXISTS max_professionals_override INT,
  ADD COLUMN IF NOT EXISTS extra_professionals INT NOT NULL DEFAULT 0 CHECK (extra_professionals >= 0);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_subscription_status_check') THEN
    ALTER TABLE public.businesses ADD CONSTRAINT businesses_subscription_status_check
      CHECK (subscription_status IN ('trialing', 'active', 'past_due', 'canceled'));
  END IF;
END $$;

-- Los negocios existentes antes de esta migración quedan activos (no se les corta el servicio)
UPDATE public.businesses SET subscription_status = 'active', trial_ends_at = NULL
WHERE created_at < NOW() - INTERVAL '1 minute' AND subscription_status = 'trialing';

/** Límites por plan. Durante la prueba aplica el plan Profesional. NULL = ilimitado. */
CREATE OR REPLACE FUNCTION public.plan_limits(p_plan TEXT)
RETURNS JSONB
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE p_plan
    WHEN 'esencial' THEN '{"branches": 1, "professionals": 3, "online_payments": false, "invoices_per_month": 50}'::JSONB
    WHEN 'premium' THEN '{"branches": 5, "professionals": null, "online_payments": true, "invoices_per_month": null}'::JSONB
    ELSE '{"branches": 2, "professionals": 8, "online_payments": true, "invoices_per_month": null}'::JSONB
  END;
$$;

CREATE OR REPLACE FUNCTION public.business_limits(p_business_id UUID)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  b public.businesses%ROWTYPE;
  v JSONB;
BEGIN
  SELECT * INTO b FROM public.businesses WHERE id = p_business_id;
  IF b.id IS NULL THEN RETURN NULL; END IF;
  v := public.plan_limits(CASE WHEN b.subscription_status = 'trialing' THEN 'profesional' ELSE b.plan END);
  IF b.max_branches_override IS NOT NULL THEN v := v || jsonb_build_object('branches', b.max_branches_override); END IF;
  IF b.max_professionals_override IS NOT NULL THEN v := v || jsonb_build_object('professionals', b.max_professionals_override); END IF;
  -- Profesionales adicionales contratados (planes Esencial y Profesional; Premium ya es ilimitado)
  IF COALESCE(b.extra_professionals, 0) > 0 AND v->>'professionals' IS NOT NULL THEN
    v := v || jsonb_build_object('professionals', (v->>'professionals')::INT + b.extra_professionals);
  END IF;
  v := v || jsonb_build_object('extra_professionals', COALESCE(b.extra_professionals, 0));
  RETURN v;
END;
$$;
GRANT EXECUTE ON FUNCTION public.business_limits(UUID) TO anon, authenticated;

/** El negocio puede recibir reservas: activo y con suscripción vigente o prueba no vencida. */
CREATE OR REPLACE FUNCTION public.business_is_operational(p_business_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = p_business_id
      AND b.status = 'active'
      AND (
        b.subscription_status = 'active'
        OR (b.subscription_status = 'trialing' AND COALESCE(b.trial_ends_at, NOW()) > NOW())
      )
  );
$$;
GRANT EXECUTE ON FUNCTION public.business_is_operational(UUID) TO anon, authenticated;

-- Solo el súper administrador cambia plan, estado, prueba y límites
CREATE OR REPLACE FUNCTION public.guard_business_admin_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (OLD.plan IS DISTINCT FROM NEW.plan
      OR OLD.status IS DISTINCT FROM NEW.status
      OR OLD.subscription_status IS DISTINCT FROM NEW.subscription_status
      OR OLD.trial_ends_at IS DISTINCT FROM NEW.trial_ends_at
      OR OLD.current_period_end IS DISTINCT FROM NEW.current_period_end
      OR OLD.max_branches_override IS DISTINCT FROM NEW.max_branches_override
      OR OLD.max_professionals_override IS DISTINCT FROM NEW.max_professionals_override
      OR OLD.extra_professionals IS DISTINCT FROM NEW.extra_professionals)
     AND public.request_is_end_user()
     AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo el súper administrador puede cambiar el plan o la suscripción del negocio';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.guard_business_admin_fields() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Sucursales
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.branches (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id         UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name                TEXT NOT NULL CHECK (char_length(name) BETWEEN 2 AND 80),
  slug                TEXT NOT NULL CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  address             TEXT NOT NULL,
  phone               TEXT,
  whatsapp            TEXT,
  email               TEXT,
  google_maps_url     TEXT,
  cover_url           TEXT,
  timezone            TEXT NOT NULL DEFAULT 'America/Guayaquil',
  sri_estab           TEXT NOT NULL DEFAULT '001' CHECK (sri_estab ~ '^[0-9]{3}$'),
  sri_pto_emi         TEXT NOT NULL DEFAULT '001' CHECK (sri_pto_emi ~ '^[0-9]{3}$'),
  sri_next_secuencial INT NOT NULL DEFAULT 1 CHECK (sri_next_secuencial BETWEEN 1 AND 999999999),
  is_main             BOOLEAN NOT NULL DEFAULT FALSE,
  is_active           BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order          INT NOT NULL DEFAULT 0,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, slug),
  UNIQUE (business_id, sri_estab, sri_pto_emi)
);
CREATE INDEX IF NOT EXISTS idx_branches_business ON public.branches(business_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_main ON public.branches(business_id) WHERE is_main;
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;

-- Sucursal principal para cada negocio existente (hereda establecimiento/secuencial SRI si existía)
INSERT INTO public.branches (business_id, name, slug, address, phone, whatsapp, email, google_maps_url, cover_url, timezone,
                             sri_estab, sri_pto_emi, sri_next_secuencial, is_main)
SELECT b.id, 'Principal', 'principal', b.address, b.phone, b.whatsapp, b.email, b.google_maps_url, b.cover_url, b.timezone,
       COALESCE(t.estab, '001'), COALESCE(t.pto_emi, '001'), COALESCE(t.next_secuencial, 1), TRUE
FROM public.businesses b
LEFT JOIN public.business_tax_settings t ON t.business_id = b.id
WHERE NOT EXISTS (SELECT 1 FROM public.branches x WHERE x.business_id = b.id);

-- ---------------------------------------------------------------------
-- 3. Rol administrador de sucursal
-- ---------------------------------------------------------------------
ALTER TABLE public.business_members ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.business_members DROP CONSTRAINT IF EXISTS business_members_role_check;
ALTER TABLE public.business_members ADD CONSTRAINT business_members_role_check
  CHECK (role IN ('owner', 'admin', 'branch_admin', 'professional'));
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'business_members_branch_admin_check') THEN
    ALTER TABLE public.business_members ADD CONSTRAINT business_members_branch_admin_check
      CHECK (role <> 'branch_admin' OR branch_id IS NOT NULL);
  END IF;
END $$;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_role_check;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('superadmin', 'admin', 'branch_admin', 'professional', 'client'));

CREATE OR REPLACE FUNCTION public.sync_profile_from_membership()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user   UUID := COALESCE(NEW.user_id, OLD.user_id);
  v_biz    UUID;
  v_role   TEXT;
  v_branch UUID;
BEGIN
  SELECT m.business_id, m.role, m.branch_id INTO v_biz, v_role, v_branch
  FROM public.business_members m
  WHERE m.user_id = v_user
  ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'branch_admin' THEN 2 ELSE 3 END, m.created_at DESC
  LIMIT 1;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles p SET
    business_id = v_biz,
    branch_id = CASE WHEN v_role = 'branch_admin' THEN v_branch ELSE NULL END,
    role = CASE
      WHEN p.role = 'superadmin' THEN 'superadmin'
      WHEN v_role IS NULL THEN 'client'
      WHEN v_role IN ('owner', 'admin') THEN 'admin'
      WHEN v_role = 'branch_admin' THEN 'branch_admin'
      ELSE 'professional'
    END
  WHERE p.id = v_user;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.sync_profile_from_membership() FROM PUBLIC, anon, authenticated;

/** ¿Puede el usuario gestionar esta sucursal? (súper admin, dueño/admin del negocio o admin de esa sucursal) */
CREATE OR REPLACE FUNCTION public.can_manage_branch(user_id UUID, p_branch_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_superadmin($1) OR EXISTS (
    SELECT 1 FROM public.branches b
    JOIN public.business_members m ON m.business_id = b.business_id
    WHERE b.id = $2 AND m.user_id = $1
      AND (m.role IN ('owner', 'admin') OR (m.role = 'branch_admin' AND m.branch_id = $2))
  );
$$;
GRANT EXECUTE ON FUNCTION public.can_manage_branch(UUID, UUID) TO anon, authenticated;

-- Agregar miembros: ahora con rol branch_admin y sucursal
DROP FUNCTION IF EXISTS public.add_business_member(UUID, UUID, TEXT);
CREATE OR REPLACE FUNCTION public.add_business_member(p_business_id UUID, p_user_id UUID, p_role TEXT DEFAULT 'professional', p_branch_id UUID DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF p_role NOT IN ('admin', 'branch_admin', 'professional', 'owner') THEN
    RAISE EXCEPTION 'Rol inválido: %', p_role;
  END IF;
  IF p_role = 'owner' AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo el súper administrador puede asignar propietarios';
  END IF;
  IF p_role = 'branch_admin' AND NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch_id AND business_id = p_business_id) THEN
    RAISE EXCEPTION 'Selecciona una sucursal válida para el administrador de sucursal';
  END IF;
  INSERT INTO public.business_members (business_id, user_id, role, branch_id)
  VALUES (p_business_id, p_user_id, p_role, CASE WHEN p_role = 'branch_admin' THEN p_branch_id ELSE NULL END)
  ON CONFLICT (business_id, user_id) DO UPDATE
    SET role = CASE WHEN public.business_members.role = 'owner' THEN 'owner' ELSE EXCLUDED.role END,
        branch_id = CASE WHEN public.business_members.role = 'owner' THEN NULL ELSE EXCLUDED.branch_id END;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.add_business_member(UUID, UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.add_business_member(UUID, UUID, TEXT, UUID) TO authenticated;

-- Políticas de sucursales
DROP POLICY IF EXISTS "Sucursales visibles" ON public.branches;
CREATE POLICY "Sucursales visibles" ON public.branches FOR SELECT
  USING (
    (is_active AND EXISTS (SELECT 1 FROM public.businesses b WHERE b.id = business_id AND b.is_visible AND b.status = 'active'))
    OR public.is_business_staff(auth.uid(), business_id)
  );
DROP POLICY IF EXISTS "Sucursales creadas por administradores" ON public.branches;
CREATE POLICY "Sucursales creadas por administradores" ON public.branches FOR INSERT
  WITH CHECK (public.is_business_admin(auth.uid(), business_id));
DROP POLICY IF EXISTS "Sucursales editadas por sus gestores" ON public.branches;
CREATE POLICY "Sucursales editadas por sus gestores" ON public.branches FOR UPDATE
  USING (public.can_manage_branch(auth.uid(), id))
  WITH CHECK (public.can_manage_branch(auth.uid(), id));
DROP POLICY IF EXISTS "Sucursales eliminadas por administradores" ON public.branches;
CREATE POLICY "Sucursales eliminadas por administradores" ON public.branches FOR DELETE
  USING (public.is_business_admin(auth.uid(), business_id) AND NOT is_main);

-- Los administradores de sucursal no pueden cambiar campos estructurales (SRI, sucursal principal)
CREATE OR REPLACE FUNCTION public.guard_branch_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.request_is_end_user() AND NOT public.is_business_admin(auth.uid(), NEW.business_id) THEN
    IF OLD.sri_estab IS DISTINCT FROM NEW.sri_estab OR OLD.sri_pto_emi IS DISTINCT FROM NEW.sri_pto_emi
       OR OLD.sri_next_secuencial IS DISTINCT FROM NEW.sri_next_secuencial OR OLD.is_main IS DISTINCT FROM NEW.is_main
       OR OLD.is_active IS DISTINCT FROM NEW.is_active OR OLD.business_id IS DISTINCT FROM NEW.business_id THEN
      RAISE EXCEPTION 'Solo el dueño del negocio puede cambiar estos datos de la sucursal';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_guard_branch_fields ON public.branches;
CREATE TRIGGER trg_guard_branch_fields BEFORE UPDATE ON public.branches
  FOR EACH ROW EXECUTE FUNCTION public.guard_branch_fields();
REVOKE EXECUTE ON FUNCTION public.guard_branch_fields() FROM PUBLIC, anon, authenticated;

-- Cada sucursal nueva recibe el siguiente número de establecimiento SRI disponible (002, 003…)
CREATE OR REPLACE FUNCTION public.branches_assign_establishment()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.branches
    WHERE business_id = NEW.business_id AND sri_estab = NEW.sri_estab AND sri_pto_emi = NEW.sri_pto_emi AND id <> NEW.id
  ) THEN
    SELECT lpad((COALESCE(MAX(sri_estab::INT), 0) + 1)::TEXT, 3, '0') INTO NEW.sri_estab
    FROM public.branches WHERE business_id = NEW.business_id;
  END IF;
  -- Slug único dentro del negocio
  IF EXISTS (SELECT 1 FROM public.branches WHERE business_id = NEW.business_id AND slug = NEW.slug AND id <> NEW.id) THEN
    NEW.slug := NEW.slug || '-' || (SELECT COUNT(*) + 1 FROM public.branches WHERE business_id = NEW.business_id);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_branches_assign_establishment ON public.branches;
CREATE TRIGGER trg_branches_assign_establishment BEFORE INSERT ON public.branches
  FOR EACH ROW EXECUTE FUNCTION public.branches_assign_establishment();
REVOKE EXECUTE ON FUNCTION public.branches_assign_establishment() FROM PUBLIC, anon, authenticated;

-- Límite de sucursales según el plan
CREATE OR REPLACE FUNCTION public.enforce_branch_limit()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_limit INT;
  v_count INT;
BEGIN
  IF NOT NEW.is_active OR NOT public.request_is_end_user() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_active THEN RETURN NEW; END IF;
  v_limit := (public.business_limits(NEW.business_id)->>'branches')::INT;
  IF v_limit IS NULL THEN RETURN NEW; END IF;
  SELECT COUNT(*) INTO v_count FROM public.branches WHERE business_id = NEW.business_id AND is_active AND id <> NEW.id;
  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'Tu plan permite hasta % sucursal(es). Cambia de plan o contáctanos para una cotización.', v_limit;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_enforce_branch_limit ON public.branches;
CREATE TRIGGER trg_enforce_branch_limit BEFORE INSERT OR UPDATE OF is_active ON public.branches
  FOR EACH ROW EXECUTE FUNCTION public.enforce_branch_limit();
REVOKE EXECUTE ON FUNCTION public.enforce_branch_limit() FROM PUBLIC, anon, authenticated;

-- Límite de profesionales activos según el plan
CREATE OR REPLACE FUNCTION public.enforce_professional_limit()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_limit INT;
  v_count INT;
BEGIN
  IF NOT NEW.is_active OR NOT public.request_is_end_user() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.is_active THEN RETURN NEW; END IF;
  v_limit := (public.business_limits(NEW.business_id)->>'professionals')::INT;
  IF v_limit IS NULL THEN RETURN NEW; END IF;
  SELECT COUNT(*) INTO v_count FROM public.professionals WHERE business_id = NEW.business_id AND is_active AND id <> NEW.id;
  IF v_count >= v_limit THEN
    RAISE EXCEPTION 'Tu plan permite hasta % profesionales activos. Agrega un profesional adicional o cambia de plan.', v_limit;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_enforce_professional_limit ON public.professionals;
CREATE TRIGGER trg_enforce_professional_limit BEFORE INSERT OR UPDATE OF is_active ON public.professionals
  FOR EACH ROW EXECUTE FUNCTION public.enforce_professional_limit();
REVOKE EXECUTE ON FUNCTION public.enforce_professional_limit() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Servicios por sucursal (catálogo común, activación y precio por sucursal)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.branch_services (
  branch_id      UUID NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  service_id     UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  price_override NUMERIC(10,2) CHECK (price_override IS NULL OR price_override >= 0),
  PRIMARY KEY (branch_id, service_id)
);
ALTER TABLE public.branch_services ENABLE ROW LEVEL SECURITY;

INSERT INTO public.branch_services (branch_id, service_id)
SELECT br.id, s.id FROM public.services s JOIN public.branches br ON br.business_id = s.business_id
ON CONFLICT DO NOTHING;

DROP POLICY IF EXISTS "Servicios por sucursal visibles" ON public.branch_services;
CREATE POLICY "Servicios por sucursal visibles" ON public.branch_services FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "Servicios por sucursal gestionados" ON public.branch_services;
CREATE POLICY "Servicios por sucursal gestionados" ON public.branch_services FOR ALL
  USING (public.can_manage_branch(auth.uid(), branch_id))
  WITH CHECK (public.can_manage_branch(auth.uid(), branch_id));

-- Un servicio nuevo se activa automáticamente en todas las sucursales del negocio
CREATE OR REPLACE FUNCTION public.services_activate_in_branches()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.branch_services (branch_id, service_id)
  SELECT id, NEW.id FROM public.branches WHERE business_id = NEW.business_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_services_activate_in_branches ON public.services;
CREATE TRIGGER trg_services_activate_in_branches AFTER INSERT ON public.services
  FOR EACH ROW EXECUTE FUNCTION public.services_activate_in_branches();
REVOKE EXECUTE ON FUNCTION public.services_activate_in_branches() FROM PUBLIC, anon, authenticated;

-- Una sucursal nueva recibe todo el catálogo del negocio
CREATE OR REPLACE FUNCTION public.branches_inherit_services()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.branch_services (branch_id, service_id)
  SELECT NEW.id, s.id FROM public.services s WHERE s.business_id = NEW.business_id
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_branches_inherit_services ON public.branches;
CREATE TRIGGER trg_branches_inherit_services AFTER INSERT ON public.branches
  FOR EACH ROW EXECUTE FUNCTION public.branches_inherit_services();
REVOKE EXECUTE ON FUNCTION public.branches_inherit_services() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Horarios de profesionales por sucursal y día
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.professional_schedules (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  professional_id UUID NOT NULL REFERENCES public.professionals(id) ON DELETE CASCADE,
  branch_id       UUID NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
  weekday         INT NOT NULL CHECK (weekday BETWEEN 1 AND 7), -- 1 = lunes … 7 = domingo
  start_time      TIME NOT NULL,
  end_time        TIME NOT NULL,
  break_start     TIME,
  break_end       TIME,
  CHECK (end_time > start_time),
  CHECK ((break_start IS NULL AND break_end IS NULL) OR (break_end > break_start)),
  UNIQUE (professional_id, weekday) -- un profesional no puede estar en dos sucursales el mismo día
);
CREATE INDEX IF NOT EXISTS idx_professional_schedules_branch ON public.professional_schedules(branch_id, weekday);
ALTER TABLE public.professional_schedules ENABLE ROW LEVEL SECURITY;

INSERT INTO public.professional_schedules (professional_id, branch_id, weekday, start_time, end_time, break_start, break_end)
SELECT pr.id, br.id, d, pr.work_start_time, pr.work_end_time, pr.break_start, pr.break_end
FROM public.professionals pr
JOIN public.branches br ON br.business_id = pr.business_id AND br.is_main
CROSS JOIN LATERAL unnest(pr.work_days) AS d
WHERE d BETWEEN 1 AND 7
ON CONFLICT DO NOTHING;

DROP POLICY IF EXISTS "Horarios visibles" ON public.professional_schedules;
CREATE POLICY "Horarios visibles" ON public.professional_schedules FOR SELECT USING (TRUE);
DROP POLICY IF EXISTS "Horarios gestionados por la sucursal" ON public.professional_schedules;
CREATE POLICY "Horarios gestionados por la sucursal" ON public.professional_schedules FOR ALL
  USING (public.can_manage_branch(auth.uid(), branch_id))
  WITH CHECK (public.can_manage_branch(auth.uid(), branch_id));

-- ---------------------------------------------------------------------
-- 6. Citas, cierres y facturas con sucursal
-- ---------------------------------------------------------------------
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE RESTRICT;
UPDATE public.appointments a SET branch_id = br.id
FROM public.branches br WHERE br.business_id = a.business_id AND br.is_main AND a.branch_id IS NULL;
ALTER TABLE public.appointments ALTER COLUMN branch_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_branch_date ON public.appointments(branch_id, appointment_date);

ALTER TABLE public.business_closures ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE;

ALTER TABLE public.electronic_invoices ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
UPDATE public.electronic_invoices e SET branch_id = a.branch_id
FROM public.appointments a WHERE a.id = e.appointment_id AND e.branch_id IS NULL;

/** Acceso a una cita: cliente, dueño/admin, gestor de la sucursal o el profesional asignado. */
CREATE OR REPLACE FUNCTION public.can_access_appointment(p_uid UUID, p_business UUID, p_branch UUID, p_professional UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_business_admin(p_uid, p_business)
    OR public.can_manage_branch(p_uid, p_branch)
    OR EXISTS (SELECT 1 FROM public.professionals pr WHERE pr.id = p_professional AND pr.user_id = p_uid);
$$;
GRANT EXECUTE ON FUNCTION public.can_access_appointment(UUID, UUID, UUID, UUID) TO authenticated;

DROP POLICY IF EXISTS "Clientes y personal pueden ver citas" ON public.appointments;
CREATE POLICY "Clientes y personal pueden ver citas" ON public.appointments FOR SELECT
  USING (auth.uid() = client_id OR public.can_access_appointment(auth.uid(), business_id, branch_id, professional_id));

DROP POLICY IF EXISTS "Solo personal inserta citas directamente" ON public.appointments;
CREATE POLICY "Solo personal inserta citas directamente" ON public.appointments FOR INSERT
  WITH CHECK (public.can_manage_branch(auth.uid(), branch_id));

DROP POLICY IF EXISTS "Solo personal actualiza citas" ON public.appointments;
CREATE POLICY "Solo personal actualiza citas" ON public.appointments FOR UPDATE
  USING (public.can_access_appointment(auth.uid(), business_id, branch_id, professional_id))
  WITH CHECK (public.can_access_appointment(auth.uid(), business_id, branch_id, professional_id));

DROP POLICY IF EXISTS "Personal autorizado puede eliminar citas" ON public.appointments;
CREATE POLICY "Personal autorizado puede eliminar citas" ON public.appointments FOR DELETE
  USING (public.can_manage_branch(auth.uid(), branch_id));

DROP POLICY IF EXISTS "Cierres gestionados por administradores" ON public.business_closures;
CREATE POLICY "Cierres gestionados por administradores" ON public.business_closures FOR ALL
  USING (public.is_business_admin(auth.uid(), business_id) OR (branch_id IS NOT NULL AND public.can_manage_branch(auth.uid(), branch_id)))
  WITH CHECK (public.is_business_admin(auth.uid(), business_id) OR (branch_id IS NOT NULL AND public.can_manage_branch(auth.uid(), branch_id)));

DROP POLICY IF EXISTS "Pagos visibles para el cliente y el personal" ON public.payments;
CREATE POLICY "Pagos visibles para el cliente y el personal" ON public.payments FOR SELECT
  USING (
    client_id = auth.uid()
    OR public.is_business_admin(auth.uid(), business_id)
    OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.id = appointment_id AND public.can_manage_branch(auth.uid(), a.branch_id))
  );

DROP POLICY IF EXISTS "Facturas visibles para el personal y el comprador" ON public.electronic_invoices;
CREATE POLICY "Facturas visibles para el personal y el comprador" ON public.electronic_invoices FOR SELECT
  USING (
    public.is_business_admin(auth.uid(), business_id)
    OR (branch_id IS NOT NULL AND public.can_manage_branch(auth.uid(), branch_id))
    OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.id = appointment_id AND a.client_id = auth.uid())
  );

-- Secuencial de factura por sucursal (establecimiento SRI)
DROP FUNCTION IF EXISTS public.allocate_invoice_secuencial(UUID);
CREATE OR REPLACE FUNCTION public.allocate_invoice_secuencial(p_branch_id UUID)
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_seq INT;
BEGIN
  UPDATE public.branches SET sri_next_secuencial = sri_next_secuencial + 1
  WHERE id = p_branch_id
  RETURNING sri_next_secuencial - 1 INTO v_seq;
  IF v_seq IS NULL THEN RAISE EXCEPTION 'Sucursal no encontrada'; END IF;
  RETURN v_seq;
END;
$$;
REVOKE ALL ON FUNCTION public.allocate_invoice_secuencial(UUID) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Disponibilidad y reserva por sucursal
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_available_slots(UUID, UUID, DATE);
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
  v_step   INTERVAL;
  v_t      TIMESTAMP;
  v_end    TIMESTAMP;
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
  v_step := make_interval(mins => COALESCE(v_biz.slot_interval_minutes, v_srv.duration_minutes));
  v_t    := p_date + v_sch.start_time;
  v_end  := p_date + v_sch.end_time;

  WHILE v_t + v_dur <= v_end LOOP
    IF v_t >= v_now + make_interval(mins => v_biz.min_advance_minutes)
       AND NOT (
         v_sch.break_start IS NOT NULL AND v_sch.break_end IS NOT NULL
         AND tsrange(v_t, v_t + v_dur, '[)') && tsrange(p_date + v_sch.break_start, p_date + v_sch.break_end, '[)')
       )
       -- Un profesional no puede tener dos citas al mismo tiempo, en ninguna sucursal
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
GRANT EXECUTE ON FUNCTION public.get_available_slots(UUID, UUID, DATE, UUID) TO anon, authenticated;

DROP FUNCTION IF EXISTS public.book_appointment(UUID, UUID, DATE, TEXT, TEXT, UUID);
CREATE OR REPLACE FUNCTION public.book_appointment(
  p_service_id      UUID,
  p_professional_id UUID,
  p_date            DATE,
  p_start_time      TEXT,
  p_branch_id       UUID,
  p_notes           TEXT DEFAULT NULL,
  p_client_id       UUID DEFAULT NULL
)
RETURNS public.appointments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid      UUID := auth.uid();
  v_client   UUID;
  v_srv      public.services%ROWTYPE;
  v_prof     public.professionals%ROWTYPE;
  v_branch   public.branches%ROWTYPE;
  v_biz      public.businesses%ROWTYPE;
  v_price    NUMERIC(10,2);
  v_window   INT;
  v_is_staff BOOLEAN;
  v_start    TIME;
  v_end      TIME;
  v_pay      BOOLEAN := FALSE;
  v_amount   NUMERIC(10,2) := 0;
  v_status   TEXT;
  v_apt      public.appointments%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión para reservar'; END IF;

  SELECT * INTO v_srv FROM public.services WHERE id = p_service_id;
  SELECT * INTO v_prof FROM public.professionals WHERE id = p_professional_id;
  SELECT * INTO v_branch FROM public.branches WHERE id = p_branch_id;
  IF v_srv.id IS NULL OR v_prof.id IS NULL OR v_branch.id IS NULL
     OR v_srv.business_id <> v_prof.business_id OR v_branch.business_id <> v_srv.business_id THEN
    RAISE EXCEPTION 'Servicio, profesional o sucursal no válidos';
  END IF;
  SELECT * INTO v_biz FROM public.businesses WHERE id = v_srv.business_id;

  v_is_staff := public.can_manage_branch(v_uid, p_branch_id);
  v_client := COALESCE(p_client_id, v_uid);
  IF v_client <> v_uid AND NOT v_is_staff THEN RAISE EXCEPTION 'No autorizado para reservar a nombre de otro cliente'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_client) THEN RAISE EXCEPTION 'Cliente no encontrado'; END IF;
  IF NOT v_is_staff AND NOT public.business_is_operational(v_biz.id) THEN
    RAISE EXCEPTION 'Este negocio no está recibiendo reservas en línea en este momento';
  END IF;

  SELECT COALESCE(bs.price_override, v_srv.price) INTO v_price
  FROM public.branch_services bs WHERE bs.branch_id = p_branch_id AND bs.service_id = p_service_id AND bs.is_active;
  IF v_price IS NULL THEN RAISE EXCEPTION 'Este servicio no está disponible en la sucursal seleccionada'; END IF;

  BEGIN
    v_start := p_start_time::TIME;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Hora inválida: %', p_start_time;
  END;
  IF v_start + make_interval(mins => v_srv.duration_minutes) <= v_start THEN RAISE EXCEPTION 'El servicio excede la jornada del día'; END IF;
  v_end := v_start + make_interval(mins => v_srv.duration_minutes);

  UPDATE public.appointments SET status = 'expired', payment_status = 'failed'
  WHERE professional_id = p_professional_id AND status = 'awaiting_payment' AND payment_expires_at < NOW();

  IF NOT v_is_staff THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.get_available_slots(p_professional_id, p_service_id, p_date, p_branch_id) s
      WHERE s.slot_start = to_char(v_start, 'HH24:MI')
    ) THEN
      RAISE EXCEPTION 'El horario seleccionado ya no está disponible. Elige otro.';
    END IF;
    IF v_srv.payment_mode <> 'none' AND v_price > 0 AND public.business_accepts_online_payments(v_biz.id) THEN
      v_pay := TRUE;
      v_amount := CASE WHEN v_srv.payment_mode = 'full' THEN v_price
                       ELSE GREATEST(ROUND(v_price * v_srv.deposit_percent / 100.0, 2), 0.01) END;
    END IF;
  END IF;

  SELECT payment_window_minutes INTO v_window FROM public.business_payment_settings WHERE business_id = v_biz.id;
  v_status := CASE WHEN v_pay THEN 'awaiting_payment' WHEN v_is_staff OR v_biz.auto_confirm THEN 'reserved' ELSE 'pending' END;

  BEGIN
    INSERT INTO public.appointments (
      business_id, branch_id, client_id, service_id, professional_id, appointment_date, start_time, end_time,
      status, notes, price_at_booking, amount_due, payment_status, payment_expires_at, source
    ) VALUES (
      v_biz.id, p_branch_id, v_client, v_srv.id, v_prof.id, p_date, v_start, v_end,
      v_status, NULLIF(TRIM(p_notes), ''), v_price, v_amount,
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
REVOKE EXECUTE ON FUNCTION public.book_appointment(UUID, UUID, DATE, TEXT, UUID, TEXT, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.book_appointment(UUID, UUID, DATE, TEXT, UUID, TEXT, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.cancel_appointment(p_appointment_id UUID, p_reason TEXT DEFAULT NULL)
RETURNS public.appointments
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_apt public.appointments%ROWTYPE;
  v_biz public.businesses%ROWTYPE;
  v_tz  TEXT;
  v_is_staff BOOLEAN;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión'; END IF;
  SELECT * INTO v_apt FROM public.appointments WHERE id = p_appointment_id FOR UPDATE;
  IF v_apt.id IS NULL THEN RAISE EXCEPTION 'Cita no encontrada'; END IF;

  v_is_staff := public.can_access_appointment(v_uid, v_apt.business_id, v_apt.branch_id, v_apt.professional_id);
  IF v_apt.client_id <> v_uid AND NOT v_is_staff THEN RAISE EXCEPTION 'No autorizado'; END IF;
  IF v_apt.status NOT IN ('pending', 'awaiting_payment', 'reserved') THEN
    RAISE EXCEPTION 'La cita no se puede cancelar en su estado actual';
  END IF;

  IF NOT v_is_staff AND v_apt.status <> 'awaiting_payment' THEN
    SELECT * INTO v_biz FROM public.businesses WHERE id = v_apt.business_id;
    SELECT timezone INTO v_tz FROM public.branches WHERE id = v_apt.branch_id;
    IF (v_apt.appointment_date + v_apt.start_time) - (NOW() AT TIME ZONE COALESCE(v_tz, v_biz.timezone))
       < make_interval(hours => v_biz.cancellation_hours) THEN
      RAISE EXCEPTION 'Solo puedes cancelar con al menos % horas de anticipación. Contacta al negocio.', v_biz.cancellation_hours;
    END IF;
  END IF;

  UPDATE public.appointments
  SET status = 'cancelled', cancelled_at = NOW(), cancel_reason = NULLIF(TRIM(p_reason), ''),
      payment_status = CASE WHEN payment_status = 'pending' THEN 'failed' ELSE payment_status END
  WHERE id = p_appointment_id
  RETURNING * INTO v_apt;
  RETURN v_apt;
END;
$$;

-- Pagos en línea solo en planes que los incluyen y con el negocio operativo
CREATE OR REPLACE FUNCTION public.business_accepts_online_payments(p_business_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.business_is_operational(p_business_id)
    AND COALESCE((public.business_limits(p_business_id)->>'online_payments')::BOOLEAN, FALSE)
    AND EXISTS (
      SELECT 1 FROM public.business_payment_settings s
      WHERE s.business_id = p_business_id AND s.enabled
        AND (s.environment = 'mock' OR s.token_encrypted IS NOT NULL)
    );
$$;

-- ---------------------------------------------------------------------
-- 8. Autoregistro: prueba de 15 días + sucursal principal
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_my_business(
  p_name        TEXT,
  p_slug        TEXT,
  p_category    TEXT,
  p_phone       TEXT,
  p_address     TEXT,
  p_description TEXT DEFAULT NULL
)
RETURNS public.businesses
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid  UUID := auth.uid();
  v_slug TEXT;
  v_biz  public.businesses%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Debes iniciar sesión para registrar tu negocio'; END IF;
  IF NOT public.is_superadmin(v_uid) AND EXISTS (SELECT 1 FROM public.business_members WHERE user_id = v_uid AND role = 'owner') THEN
    RAISE EXCEPTION 'Tu cuenta ya tiene un negocio registrado. Puedes agregar sucursales desde tu panel.';
  END IF;
  IF char_length(TRIM(COALESCE(p_name, ''))) < 2 THEN RAISE EXCEPTION 'El nombre del negocio es obligatorio'; END IF;
  IF char_length(TRIM(COALESCE(p_phone, ''))) < 7 THEN RAISE EXCEPTION 'Ingresa un teléfono de contacto válido'; END IF;
  IF char_length(TRIM(COALESCE(p_address, ''))) < 5 THEN RAISE EXCEPTION 'Ingresa la dirección del local'; END IF;

  v_slug := trim(both '-' FROM regexp_replace(lower(COALESCE(NULLIF(TRIM(p_slug), ''), p_name)), '[^a-z0-9]+', '-', 'g'));
  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_slug) < 3 THEN
    RAISE EXCEPTION 'La dirección web (slug) debe tener al menos 3 letras o números';
  END IF;
  IF EXISTS (SELECT 1 FROM public.businesses WHERE slug = v_slug) THEN
    RAISE EXCEPTION 'La dirección web "%" ya está en uso, elige otra', v_slug;
  END IF;

  INSERT INTO public.businesses (name, slug, description, category, phone, address, is_visible, plan, status,
                                 subscription_status, trial_ends_at)
  VALUES (TRIM(p_name), v_slug, NULLIF(TRIM(p_description), ''), COALESCE(NULLIF(TRIM(p_category), ''), 'General'),
          TRIM(p_phone), TRIM(p_address), FALSE, 'profesional', 'active', 'trialing', NOW() + INTERVAL '15 days')
  RETURNING * INTO v_biz;

  INSERT INTO public.branches (business_id, name, slug, address, phone, is_main)
  VALUES (v_biz.id, 'Principal', 'principal', TRIM(p_address), TRIM(p_phone), TRUE);

  INSERT INTO public.business_members (business_id, user_id, role) VALUES (v_biz.id, v_uid, 'owner');
  RETURN v_biz;
EXCEPTION
  WHEN check_violation THEN
    RAISE EXCEPTION 'La dirección web "%" no está permitida, elige otra', v_slug;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_my_business(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_my_business(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- Catálogo público: solo negocios operativos (con suscripción o prueba vigente)
DROP POLICY IF EXISTS "Lectura pública de negocios visibles" ON public.businesses;
CREATE POLICY "Lectura pública de negocios visibles" ON public.businesses FOR SELECT
  USING ((is_visible AND public.business_is_operational(id)) OR public.is_business_staff(auth.uid(), id));

-- ---------------------------------------------------------------------
-- 9. Métricas por sucursal
-- ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.business_metrics(UUID, DATE, DATE, UUID, UUID);
CREATE OR REPLACE FUNCTION public.business_metrics(
  p_business_id     UUID,
  p_from            DATE,
  p_to              DATE,
  p_professional_id UUID DEFAULT NULL,
  p_service_id      UUID DEFAULT NULL,
  p_branch_id       UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_days      INT;
  v_prev_from DATE;
  v_prev_to   DATE;
  v_result    JSONB;
BEGIN
  IF p_branch_id IS NULL THEN
    IF NOT public.is_business_admin(auth.uid(), p_business_id) THEN RAISE EXCEPTION 'No autorizado'; END IF;
  ELSIF NOT public.can_manage_branch(auth.uid(), p_branch_id)
     OR NOT EXISTS (SELECT 1 FROM public.branches WHERE id = p_branch_id AND business_id = p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF p_to < p_from THEN RAISE EXCEPTION 'Rango de fechas inválido'; END IF;
  IF p_to - p_from > 731 THEN RAISE EXCEPTION 'El rango máximo es de 2 años'; END IF;

  v_days := p_to - p_from + 1;
  v_prev_to := p_from - 1;
  v_prev_from := p_from - v_days;

  WITH base AS (
    SELECT a.id, a.client_id, a.service_id, a.professional_id, a.branch_id, a.appointment_date, a.start_time, a.end_time,
           a.status, a.source,
           COALESCE(a.price_at_booking, s.price) AS price,
           s.name AS service_name, pr.name AS professional_name, br.name AS branch_name,
           EXTRACT(EPOCH FROM (a.end_time - a.start_time)) / 60.0 AS minutes,
           CASE WHEN a.appointment_date BETWEEN p_from AND p_to THEN 'cur' ELSE 'prev' END AS period
    FROM public.appointments a
    JOIN public.services s ON s.id = a.service_id
    JOIN public.professionals pr ON pr.id = a.professional_id
    JOIN public.branches br ON br.id = a.branch_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date BETWEEN v_prev_from AND p_to
      AND a.status <> 'expired'
      AND (p_branch_id IS NULL OR a.branch_id = p_branch_id)
      AND (p_professional_id IS NULL OR a.professional_id = p_professional_id)
      AND (p_service_id IS NULL OR a.service_id = p_service_id)
  ),
  pays AS (
    SELECT p.amount_cents,
           CASE WHEN a.appointment_date BETWEEN p_from AND p_to THEN 'cur' ELSE 'prev' END AS period
    FROM public.payments p
    JOIN public.appointments a ON a.id = p.appointment_id
    WHERE p.business_id = p_business_id AND p.status = 'approved'
      AND a.appointment_date BETWEEN v_prev_from AND p_to
      AND (p_branch_id IS NULL OR a.branch_id = p_branch_id)
      AND (p_professional_id IS NULL OR a.professional_id = p_professional_id)
      AND (p_service_id IS NULL OR a.service_id = p_service_id)
  ),
  capacity AS (
    SELECT COALESCE(SUM(
             EXTRACT(EPOCH FROM (sch.end_time - sch.start_time)) / 60.0
             - COALESCE(EXTRACT(EPOCH FROM (sch.break_end - sch.break_start)) / 60.0, 0)
           ), 0) AS minutes
    FROM public.professional_schedules sch
    JOIN public.professionals pr ON pr.id = sch.professional_id
    CROSS JOIN generate_series(p_from, p_to, INTERVAL '1 day') AS d
    WHERE pr.business_id = p_business_id AND pr.is_active
      AND (p_branch_id IS NULL OR sch.branch_id = p_branch_id)
      AND (p_professional_id IS NULL OR pr.id = p_professional_id)
      AND sch.weekday = EXTRACT(ISODOW FROM d)::INT
      AND NOT EXISTS (
        SELECT 1 FROM public.business_closures c
        WHERE c.business_id = p_business_id AND c.closure_date = d::DATE
          AND (c.branch_id IS NULL OR c.branch_id = sch.branch_id)
          AND (c.professional_id IS NULL OR c.professional_id = pr.id)
      )
  ),
  kpi AS (
    SELECT b.period,
      COUNT(*) AS total,
      COUNT(*) FILTER (WHERE b.status = 'attended') AS attended,
      COUNT(*) FILTER (WHERE b.status = 'cancelled') AS cancelled,
      COUNT(*) FILTER (WHERE b.status = 'no_show') AS no_show,
      COUNT(*) FILTER (WHERE b.status IN ('pending', 'reserved', 'awaiting_payment')) AS upcoming,
      COUNT(*) FILTER (WHERE b.source = 'online') AS online,
      COALESCE(SUM(b.price) FILTER (WHERE b.status = 'attended'), 0) AS revenue_attended,
      COALESCE(SUM(b.price) FILTER (WHERE b.status IN ('pending', 'reserved', 'awaiting_payment')), 0) AS revenue_projected,
      COUNT(DISTINCT b.client_id) AS unique_clients,
      COALESCE(SUM(b.minutes) FILTER (WHERE b.status IN ('pending', 'reserved', 'awaiting_payment', 'attended')), 0) AS booked_minutes
    FROM base b GROUP BY b.period
  ),
  kpi_cur AS (SELECT * FROM kpi WHERE period = 'cur'),
  kpi_prev AS (SELECT * FROM kpi WHERE period = 'prev')
  SELECT jsonb_build_object(
    'range', jsonb_build_object('from', p_from, 'to', p_to, 'previous_from', v_prev_from, 'previous_to', v_prev_to),
    'current', jsonb_build_object(
      'total', COALESCE((SELECT total FROM kpi_cur), 0),
      'attended', COALESCE((SELECT attended FROM kpi_cur), 0),
      'cancelled', COALESCE((SELECT cancelled FROM kpi_cur), 0),
      'no_show', COALESCE((SELECT no_show FROM kpi_cur), 0),
      'upcoming', COALESCE((SELECT upcoming FROM kpi_cur), 0),
      'online', COALESCE((SELECT online FROM kpi_cur), 0),
      'revenue_attended', COALESCE((SELECT revenue_attended FROM kpi_cur), 0),
      'revenue_projected', COALESCE((SELECT revenue_projected FROM kpi_cur), 0),
      'revenue_collected', COALESCE((SELECT SUM(amount_cents) FROM pays WHERE period = 'cur'), 0) / 100.0,
      'unique_clients', COALESCE((SELECT unique_clients FROM kpi_cur), 0),
      'new_clients', (
        SELECT COUNT(DISTINCT b.client_id) FROM base b
        WHERE b.period = 'cur' AND NOT EXISTS (
          SELECT 1 FROM public.appointments a2
          WHERE a2.business_id = p_business_id AND a2.client_id = b.client_id
            AND a2.appointment_date < p_from AND a2.status <> 'expired'
        )
      ),
      'booked_minutes', COALESCE((SELECT booked_minutes FROM kpi_cur), 0),
      'capacity_minutes', (SELECT minutes FROM capacity)
    ),
    'previous', jsonb_build_object(
      'total', COALESCE((SELECT total FROM kpi_prev), 0),
      'attended', COALESCE((SELECT attended FROM kpi_prev), 0),
      'cancelled', COALESCE((SELECT cancelled FROM kpi_prev), 0),
      'no_show', COALESCE((SELECT no_show FROM kpi_prev), 0),
      'revenue_attended', COALESCE((SELECT revenue_attended FROM kpi_prev), 0),
      'revenue_collected', COALESCE((SELECT SUM(amount_cents) FROM pays WHERE period = 'prev'), 0) / 100.0,
      'unique_clients', COALESCE((SELECT unique_clients FROM kpi_prev), 0)
    ),
    'rating', (
      SELECT jsonb_build_object('average', ROUND(AVG(r.rating)::NUMERIC, 2), 'count', COUNT(*))
      FROM public.reviews r WHERE r.business_id = p_business_id AND r.created_at::DATE BETWEEN p_from AND p_to
    ),
    'daily', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', d.day::DATE, 'appointments', COALESCE(x.total, 0), 'attended', COALESCE(x.attended, 0),
        'cancelled', COALESCE(x.cancelled, 0), 'revenue', COALESCE(x.revenue, 0)
      ) ORDER BY d.day), '[]'::JSONB)
      FROM generate_series(p_from, p_to, INTERVAL '1 day') AS d(day)
      LEFT JOIN (
        SELECT appointment_date,
               COUNT(*) FILTER (WHERE status <> 'cancelled') AS total,
               COUNT(*) FILTER (WHERE status = 'attended') AS attended,
               COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
               SUM(price) FILTER (WHERE status = 'attended') AS revenue
        FROM base WHERE period = 'cur' GROUP BY appointment_date
      ) x ON x.appointment_date = d.day::DATE
    ),
    'by_branch', (
      SELECT COALESCE(jsonb_agg(t ORDER BY t.count DESC), '[]'::JSONB) FROM (
        SELECT branch_id AS id, branch_name AS name, COUNT(*) AS count,
               COUNT(*) FILTER (WHERE status = 'attended') AS attended,
               COALESCE(SUM(price) FILTER (WHERE status = 'attended'), 0) AS revenue
        FROM base WHERE period = 'cur' AND status <> 'cancelled'
        GROUP BY branch_id, branch_name
      ) t
    ),
    'by_service', (
      SELECT COALESCE(jsonb_agg(t ORDER BY t.count DESC), '[]'::JSONB) FROM (
        SELECT service_id AS id, service_name AS name, COUNT(*) AS count,
               COUNT(*) FILTER (WHERE status = 'attended') AS attended,
               COALESCE(SUM(price) FILTER (WHERE status = 'attended'), 0) AS revenue
        FROM base WHERE period = 'cur' AND status <> 'cancelled'
        GROUP BY service_id, service_name
      ) t
    ),
    'by_professional', (
      SELECT COALESCE(jsonb_agg(t ORDER BY t.count DESC), '[]'::JSONB) FROM (
        SELECT professional_id AS id, professional_name AS name, COUNT(*) AS count,
               COUNT(*) FILTER (WHERE status = 'attended') AS attended,
               COUNT(*) FILTER (WHERE status = 'no_show') AS no_show,
               COALESCE(SUM(price) FILTER (WHERE status = 'attended'), 0) AS revenue,
               COALESCE(SUM(minutes) FILTER (WHERE status IN ('pending', 'reserved', 'awaiting_payment', 'attended')), 0) AS booked_minutes
        FROM base WHERE period = 'cur' GROUP BY professional_id, professional_name
      ) t
    ),
    'by_status', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('status', status, 'count', c) ORDER BY c DESC), '[]'::JSONB)
      FROM (SELECT status, COUNT(*) AS c FROM base WHERE period = 'cur' GROUP BY status) t
    ),
    'by_hour', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('hour', h, 'count', c) ORDER BY h), '[]'::JSONB)
      FROM (SELECT EXTRACT(HOUR FROM start_time)::INT AS h, COUNT(*) AS c
            FROM base WHERE period = 'cur' AND status <> 'cancelled' GROUP BY 1) t
    ),
    'by_weekday', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('weekday', w, 'count', c) ORDER BY w), '[]'::JSONB)
      FROM (SELECT EXTRACT(ISODOW FROM appointment_date)::INT AS w, COUNT(*) AS c
            FROM base WHERE period = 'cur' AND status <> 'cancelled' GROUP BY 1) t
    )
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.business_metrics(UUID, DATE, DATE, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.business_metrics(UUID, DATE, DATE, UUID, UUID, UUID) TO authenticated;

-- Resumen tributario con desglose por establecimiento (sucursal)
CREATE OR REPLACE FUNCTION public.tax_period_summary(p_business_id UUID, p_from DATE, p_to DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id) AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  WITH inv AS (
    SELECT * FROM public.electronic_invoices
    WHERE business_id = p_business_id AND status = 'authorized' AND fecha_emision BETWEEN p_from AND p_to
  ),
  pending_apts AS (
    SELECT a.id, a.price_at_booking FROM public.appointments a
    WHERE a.business_id = p_business_id AND a.status = 'attended' AND a.appointment_date BETWEEN p_from AND p_to
      AND NOT EXISTS (SELECT 1 FROM public.electronic_invoices e WHERE e.appointment_id = a.id AND e.status = 'authorized')
  )
  SELECT jsonb_build_object(
    'from', p_from, 'to', p_to,
    'invoices', (SELECT COUNT(*) FROM inv),
    'subtotal_iva', (SELECT COALESCE(SUM(subtotal_iva), 0) FROM inv),
    'subtotal_0', (SELECT COALESCE(SUM(subtotal_0), 0) FROM inv),
    'iva', (SELECT COALESCE(SUM(iva), 0) FROM inv),
    'total', (SELECT COALESCE(SUM(total), 0) FROM inv),
    'by_rate', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('rate', iva_rate, 'base', base, 'iva', iva, 'count', c) ORDER BY iva_rate DESC), '[]'::JSONB)
      FROM (SELECT iva_rate, SUM(subtotal_iva) AS base, SUM(iva) AS iva, COUNT(*) AS c FROM inv GROUP BY iva_rate) t
    ),
    'by_establishment', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('estab', estab, 'branch', branch, 'total', total, 'iva', iva, 'count', c) ORDER BY estab), '[]'::JSONB)
      FROM (
        SELECT inv.estab, MAX(br.name) AS branch, SUM(inv.total) AS total, SUM(inv.iva) AS iva, COUNT(*) AS c
        FROM inv LEFT JOIN public.branches br ON br.id = inv.branch_id GROUP BY inv.estab
      ) t
    ),
    'not_authorized', (
      SELECT COUNT(*) FROM public.electronic_invoices
      WHERE business_id = p_business_id AND fecha_emision BETWEEN p_from AND p_to
        AND status IN ('pending', 'signed', 'received', 'error', 'rejected')
    ),
    'attended_without_invoice', (SELECT COUNT(*) FROM pending_apts),
    'attended_without_invoice_amount', (SELECT COALESCE(SUM(price_at_booking), 0) FROM pending_apts)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

-- Plataforma: estado de suscripciones
CREATE OR REPLACE FUNCTION public.platform_metrics()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT public.is_superadmin(auth.uid()) THEN RAISE EXCEPTION 'No autorizado'; END IF;
  SELECT jsonb_build_object(
    'businesses', (SELECT COUNT(*) FROM public.businesses),
    'branches', (SELECT COUNT(*) FROM public.branches WHERE is_active),
    'active_businesses', (SELECT COUNT(*) FROM public.businesses WHERE public.business_is_operational(id) AND is_visible),
    'users', (SELECT COUNT(*) FROM public.profiles),
    'clients', (SELECT COUNT(*) FROM public.profiles WHERE role = 'client'),
    'appointments', (SELECT COUNT(*) FROM public.appointments WHERE status <> 'expired'),
    'attended', (SELECT COUNT(*) FROM public.appointments WHERE status = 'attended'),
    'revenue_attended', (SELECT COALESCE(SUM(price_at_booking), 0) FROM public.appointments WHERE status = 'attended'),
    'revenue_collected', (SELECT COALESCE(SUM(amount_cents), 0) / 100.0 FROM public.payments WHERE status = 'approved'),
    'plans', (SELECT COALESCE(jsonb_object_agg(plan, c), '{}'::JSONB) FROM (SELECT plan, COUNT(*) AS c FROM public.businesses GROUP BY plan) t),
    'subscriptions', (SELECT COALESCE(jsonb_object_agg(subscription_status, c), '{}'::JSONB)
                      FROM (SELECT subscription_status, COUNT(*) AS c FROM public.businesses GROUP BY subscription_status) t),
    'trials_expiring', (SELECT COUNT(*) FROM public.businesses WHERE subscription_status = 'trialing' AND trial_ends_at BETWEEN NOW() AND NOW() + INTERVAL '5 days'),
    'monthly', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'month', to_char(m.month, 'YYYY-MM'),
        'appointments', (SELECT COUNT(*) FROM public.appointments a WHERE date_trunc('month', a.appointment_date) = m.month AND a.status <> 'expired'),
        'new_businesses', (SELECT COUNT(*) FROM public.businesses b WHERE date_trunc('month', b.created_at) = m.month),
        'new_users', (SELECT COUNT(*) FROM public.profiles p WHERE date_trunc('month', p.created_at) = m.month),
        'revenue', (SELECT COALESCE(SUM(a.price_at_booking), 0) FROM public.appointments a WHERE date_trunc('month', a.appointment_date) = m.month AND a.status = 'attended')
      ) ORDER BY m.month), '[]'::JSONB)
      FROM generate_series(date_trunc('month', NOW()) - INTERVAL '11 months', date_trunc('month', NOW()), INTERVAL '1 month') AS m(month)
    ),
    'top_businesses', (
      SELECT COALESCE(jsonb_agg(t ORDER BY t.appointments DESC), '[]'::JSONB) FROM (
        SELECT b.id, b.name, b.slug, b.plan, b.subscription_status, COUNT(a.id) AS appointments,
               COALESCE(SUM(a.price_at_booking) FILTER (WHERE a.status = 'attended'), 0) AS revenue
        FROM public.businesses b
        LEFT JOIN public.appointments a ON a.business_id = b.id
          AND a.appointment_date >= (NOW() - INTERVAL '30 days')::DATE AND a.status <> 'expired'
        GROUP BY b.id ORDER BY COUNT(a.id) DESC LIMIT 10
      ) t
    )
  ) INTO v_result;
  RETURN v_result;
END;
$$;
