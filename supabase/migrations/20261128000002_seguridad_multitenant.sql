-- =====================================================================
-- 0002 · FASE 0 + FASE 1: SEGURIDAD Y MULTI-TENANT REAL
-- - Corrige la escalada de privilegios en el registro (rol desde metadata)
-- - Introduce business_members (un usuario puede pertenecer a varios negocios)
-- - Restringe la lectura de perfiles, reseñas verificadas, slugs reservados
-- Idempotente: se puede volver a ejecutar sin perder datos.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Funciones de seguridad con search_path fijo
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_superadmin(user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = $1 AND p.role = 'superadmin');
$$;

-- ---------------------------------------------------------------------
-- 2. Membresías por negocio (fuente de verdad del multi-tenant)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_members (
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES public.profiles(id)   ON DELETE CASCADE,
  role        TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'professional')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (business_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_business_members_user ON public.business_members(user_id);
ALTER TABLE public.business_members ENABLE ROW LEVEL SECURITY;

-- Migrar las asignaciones existentes (profiles.business_id + professionals.user_id)
INSERT INTO public.business_members (business_id, user_id, role)
SELECT business_id, id, CASE WHEN role = 'admin' THEN 'admin' ELSE 'professional' END
FROM public.profiles
WHERE business_id IS NOT NULL AND role IN ('admin', 'professional')
ON CONFLICT DO NOTHING;

INSERT INTO public.business_members (business_id, user_id, role)
SELECT pr.business_id, pr.user_id, 'professional'
FROM public.professionals pr
JOIN public.profiles p ON p.id = pr.user_id
WHERE pr.user_id IS NOT NULL
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.is_business_admin(user_id UUID, biz_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_superadmin($1) OR EXISTS (
    SELECT 1 FROM public.business_members m
    WHERE m.user_id = $1 AND m.business_id = $2 AND m.role IN ('owner', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_business_staff(user_id UUID, biz_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_superadmin($1) OR EXISTS (
    SELECT 1 FROM public.business_members m
    WHERE m.user_id = $1 AND m.business_id = $2
  );
$$;

DROP POLICY IF EXISTS "Miembros visibles para el propio usuario y administradores" ON public.business_members;
CREATE POLICY "Miembros visibles para el propio usuario y administradores"
  ON public.business_members FOR SELECT
  USING (user_id = auth.uid() OR public.is_business_staff(auth.uid(), business_id));
-- Sin políticas de escritura: se gestiona solo vía RPC (add_business_member / admin_set_user_role).

-- ---------------------------------------------------------------------
-- 3. Guardia de privilegios en perfiles (con bypass controlado para RPC)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_profile_update_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (OLD.role IS DISTINCT FROM NEW.role OR OLD.business_id IS DISTINCT FROM NEW.business_id) THEN
    IF COALESCE(current_setting('app.bypass_profile_guard', true), 'off') <> 'on'
       AND NOT public.is_superadmin(auth.uid())
       AND session_user NOT IN ('postgres', 'supabase_admin')
       AND COALESCE(auth.role(), '') <> 'service_role' THEN
      RAISE EXCEPTION 'No tiene permisos para modificar el rol o la empresa asociada del perfil.';
    END IF;
  END IF;
  IF OLD.email IS DISTINCT FROM NEW.email
     AND NOT public.is_superadmin(auth.uid())
     AND session_user NOT IN ('postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role' THEN
    NEW.email := OLD.email; -- el correo se sincroniza desde auth, no desde el cliente
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_check_profile_update ON public.profiles;
CREATE TRIGGER trigger_check_profile_update
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.check_profile_update_privileges();

-- Mantiene profiles.role / profiles.business_id como "rol principal" (compatibilidad con el front)
CREATE OR REPLACE FUNCTION public.sync_profile_from_membership()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user UUID := COALESCE(NEW.user_id, OLD.user_id);
  v_biz  UUID;
  v_role TEXT;
BEGIN
  SELECT m.business_id, m.role INTO v_biz, v_role
  FROM public.business_members m
  WHERE m.user_id = v_user
  ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, m.created_at DESC
  LIMIT 1;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles p SET
    business_id = v_biz,
    role = CASE
      WHEN p.role = 'superadmin' THEN 'superadmin'
      WHEN v_role IS NULL THEN 'client'
      WHEN v_role IN ('owner', 'admin') THEN 'admin'
      ELSE 'professional'
    END
  WHERE p.id = v_user;
  PERFORM set_config('app.bypass_profile_guard', 'off', true);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_business_members_sync ON public.business_members;
CREATE TRIGGER trg_business_members_sync
  AFTER INSERT OR UPDATE OR DELETE ON public.business_members
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_from_membership();

-- ---------------------------------------------------------------------
-- 4. Registro de usuarios: SIEMPRE rol cliente (corrige escalada a superadmin)
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name, role, phone, created_at)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''), split_part(NEW.email, '@', 1)),
    'client',
    NULLIF(TRIM(NEW.raw_user_meta_data->>'phone'), ''),
    NOW()
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Promover superadmin: solo desde el SQL Editor (postgres / service_role)
CREATE OR REPLACE FUNCTION public.promote_superadmin(p_email TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM set_config('app.bypass_profile_guard', 'on', true);
  UPDATE public.profiles SET role = 'superadmin' WHERE lower(email) = lower(TRIM(p_email));
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No existe un perfil con el correo %', p_email;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.promote_superadmin(TEXT) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Perfiles: visibilidad restringida e inserción segura
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_view_profile(target UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT $1 = auth.uid()
    OR public.is_superadmin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.business_members me
      WHERE me.user_id = auth.uid()
        AND (
          EXISTS (SELECT 1 FROM public.business_members o WHERE o.user_id = $1 AND o.business_id = me.business_id)
          OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.client_id = $1 AND a.business_id = me.business_id)
        )
    );
$$;

DROP POLICY IF EXISTS "Permitir lectura de perfiles autenticados" ON public.profiles;
DROP POLICY IF EXISTS "Perfiles visibles según relación" ON public.profiles;
CREATE POLICY "Perfiles visibles según relación"
  ON public.profiles FOR SELECT
  USING (public.can_view_profile(id));

DROP POLICY IF EXISTS "Permitir inserción de propio perfil o por Super Admin" ON public.profiles;
CREATE POLICY "Permitir inserción de propio perfil o por Super Admin"
  ON public.profiles FOR INSERT
  WITH CHECK (
    (auth.uid() = id AND role = 'client' AND business_id IS NULL)
    OR public.is_superadmin(auth.uid())
  );

-- ---------------------------------------------------------------------
-- 6. RPC de gestión de equipo
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.find_profile_by_email(p_business_id UUID, p_email TEXT)
RETURNS TABLE (id UUID, email TEXT, full_name TEXT, phone TEXT, role TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  RETURN QUERY
    SELECT p.id, p.email::TEXT, p.full_name::TEXT, p.phone::TEXT, p.role::TEXT
    FROM public.profiles p
    WHERE lower(p.email) = lower(TRIM(p_email))
    LIMIT 1;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_business_member(p_business_id UUID, p_user_id UUID, p_role TEXT DEFAULT 'professional')
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF p_role NOT IN ('admin', 'professional', 'owner') THEN
    RAISE EXCEPTION 'Rol inválido: %', p_role;
  END IF;
  IF p_role = 'owner' AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo el súper administrador puede asignar propietarios';
  END IF;
  INSERT INTO public.business_members (business_id, user_id, role)
  VALUES (p_business_id, p_user_id, p_role)
  ON CONFLICT (business_id, user_id) DO UPDATE
    SET role = CASE WHEN public.business_members.role = 'owner' THEN 'owner' ELSE EXCLUDED.role END;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_business_member(p_business_id UUID, p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF EXISTS (SELECT 1 FROM public.business_members WHERE business_id = p_business_id AND user_id = p_user_id AND role = 'owner')
     AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'No se puede quitar al propietario del negocio';
  END IF;
  DELETE FROM public.business_members WHERE business_id = p_business_id AND user_id = p_user_id;
END;
$$;

-- Gestión global de roles (solo superadmin) — usado por el panel Súper Admin
CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id UUID, p_role TEXT, p_business_id UUID DEFAULT NULL)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo el súper administrador puede cambiar roles globales';
  END IF;
  IF p_role NOT IN ('superadmin', 'admin', 'professional', 'client') THEN
    RAISE EXCEPTION 'Rol inválido: %', p_role;
  END IF;
  IF p_user_id = auth.uid() AND p_role <> 'superadmin' THEN
    RAISE EXCEPTION 'No puedes quitarte a ti mismo el rol de súper administrador';
  END IF;

  PERFORM set_config('app.bypass_profile_guard', 'on', true);

  IF p_role = 'superadmin' THEN
    UPDATE public.profiles SET role = 'superadmin' WHERE id = p_user_id;
    RETURN;
  END IF;

  -- Cualquier otro rol deja de ser superadmin
  UPDATE public.profiles SET role = 'client' WHERE id = p_user_id AND role = 'superadmin';

  IF p_role = 'client' THEN
    DELETE FROM public.business_members WHERE user_id = p_user_id;
    UPDATE public.profiles SET role = 'client', business_id = NULL WHERE id = p_user_id;
    RETURN;
  END IF;

  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Debe indicar el negocio para el rol %', p_role;
  END IF;

  INSERT INTO public.business_members (business_id, user_id, role)
  VALUES (p_business_id, p_user_id, p_role)
  ON CONFLICT (business_id, user_id) DO UPDATE SET role = EXCLUDED.role;
END;
$$;

-- ---------------------------------------------------------------------
-- 7. Negocios: plan, estado, zona horaria, slugs válidos y reservados
-- ---------------------------------------------------------------------
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'America/Guayaquil',
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS whatsapp TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_plan_check') THEN
    ALTER TABLE public.businesses ADD CONSTRAINT businesses_plan_check CHECK (plan IN ('free', 'pro', 'premium'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_status_check') THEN
    ALTER TABLE public.businesses ADD CONSTRAINT businesses_status_check CHECK (status IN ('active', 'suspended'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'businesses_slug_format') THEN
    -- Normalizar slugs existentes (minúsculas, guiones) antes de validar
    UPDATE public.businesses
    SET slug = trim(both '-' FROM regexp_replace(lower(slug), '[^a-z0-9]+', '-', 'g'))
    WHERE slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$';
    UPDATE public.businesses SET slug = slug || '-negocio'
    WHERE slug IN ('admin', 'superadmin', 'my-appointments', 'negocios', 'para-negocios', 'pago',
                   'api', 'catalog', 'login', 'registro', 'assets', 'static', 'mis-citas', 'onboarding');
    ALTER TABLE public.businesses ADD CONSTRAINT businesses_slug_format CHECK (
      slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      AND slug NOT IN ('admin', 'superadmin', 'my-appointments', 'negocios', 'para-negocios', 'pago',
                       'api', 'catalog', 'login', 'registro', 'assets', 'static', 'mis-citas', 'onboarding')
    );
  END IF;
END $$;

-- Los administradores de negocio no pueden cambiar su propio plan ni estado
CREATE OR REPLACE FUNCTION public.guard_business_admin_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (OLD.plan IS DISTINCT FROM NEW.plan OR OLD.status IS DISTINCT FROM NEW.status)
     AND NOT public.is_superadmin(auth.uid())
     AND session_user NOT IN ('postgres', 'supabase_admin')
     AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Solo el súper administrador puede cambiar el plan o el estado del negocio';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_business_admin_fields ON public.businesses;
CREATE TRIGGER trg_guard_business_admin_fields
  BEFORE UPDATE ON public.businesses
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_admin_fields();

-- Visibilidad pública: solo negocios visibles y activos (el personal ve el suyo siempre)
DROP POLICY IF EXISTS "Permitir lectura pública de negocios" ON public.businesses;
DROP POLICY IF EXISTS "Lectura pública de negocios visibles" ON public.businesses;
CREATE POLICY "Lectura pública de negocios visibles"
  ON public.businesses FOR SELECT
  USING ((is_visible AND status = 'active') OR public.is_business_staff(auth.uid(), id));

-- ---------------------------------------------------------------------
-- 8. Reseñas: solo clientes con una cita atendida; nombre tomado del perfil
-- ---------------------------------------------------------------------
DROP POLICY IF EXISTS "Permitir inserción de reseñas a clientes autenticados" ON public.reviews;
DROP POLICY IF EXISTS "Reseñas solo de clientes atendidos" ON public.reviews;
CREATE POLICY "Reseñas solo de clientes atendidos"
  ON public.reviews FOR INSERT
  WITH CHECK (
    auth.uid() = client_id
    AND EXISTS (
      SELECT 1 FROM public.appointments a
      WHERE a.client_id = auth.uid() AND a.business_id = reviews.business_id AND a.status = 'attended'
    )
  );

CREATE OR REPLACE FUNCTION public.reviews_set_client_name()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  SELECT full_name INTO NEW.client_name FROM public.profiles WHERE id = NEW.client_id;
  NEW.is_verified := TRUE;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reviews_set_client_name ON public.reviews;
CREATE TRIGGER trg_reviews_set_client_name
  BEFORE INSERT ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.reviews_set_client_name();

-- ---------------------------------------------------------------------
-- 9. Trigger de borrado de profesional: quitar la membresía en vez de tocar el perfil
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_before_delete_professional()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.client_histories SET appointment_id = NULL
  WHERE appointment_id IN (SELECT id FROM public.appointments WHERE professional_id = OLD.id);

  DELETE FROM public.appointments WHERE professional_id = OLD.id;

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
  UPDATE public.client_histories SET appointment_id = NULL
  WHERE appointment_id IN (SELECT id FROM public.appointments WHERE service_id = OLD.id);
  DELETE FROM public.appointments WHERE service_id = OLD.id;
  UPDATE public.professionals SET service_ids = array_remove(service_ids, OLD.id) WHERE OLD.id = ANY(service_ids);
  RETURN OLD;
END;
$$;
