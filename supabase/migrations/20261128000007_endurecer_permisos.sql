-- =====================================================================
-- 0007 · ENDURECIMIENTO (hallazgos del Security Advisor de Supabase)
-- - Funciones de trigger: nadie debe poder invocarlas vía /rest/v1/rpc
-- - RPC que requieren sesión: sin EXECUTE para el rol anónimo
-- - search_path fijo en funciones auxiliares
-- Nota: is_superadmin / is_business_admin / is_business_staff / can_view_profile
-- conservan EXECUTE para anon porque las usan las políticas RLS de lectura pública.
-- =====================================================================

-- Funciones de trigger (se disparan igual; solo se impide llamarlas como RPC)
REVOKE EXECUTE ON FUNCTION public.check_profile_update_privileges() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_business_admin_fields() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_before_delete_professional() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_before_delete_service() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reviews_set_client_name() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.sync_profile_from_membership() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.touch_updated_at() FROM PUBLIC, anon, authenticated;

-- RPC que exigen usuario autenticado
REVOKE EXECUTE ON FUNCTION public.add_business_member(UUID, UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.remove_business_member(UUID, UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_set_user_role(UUID, TEXT, UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.find_profile_by_email(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.book_appointment(UUID, UUID, DATE, TEXT, TEXT, UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.cancel_appointment(UUID, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.create_my_business(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.business_metrics(UUID, DATE, DATE, UUID, UUID) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.platform_metrics() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.add_business_member(UUID, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_business_member(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(UUID, TEXT, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.find_profile_by_email(UUID, TEXT) TO authenticated;

-- search_path fijo
ALTER FUNCTION public.touch_updated_at() SET search_path = public;
ALTER FUNCTION public.storage_business_from_path(TEXT) SET search_path = public;

-- Guardias basadas en el rol del JWT (anon/authenticated) en lugar de session_user:
-- toda petición desde la app lleva JWT; el SQL Editor y service_role quedan permitidos.
CREATE OR REPLACE FUNCTION public.request_is_end_user()
RETURNS BOOLEAN
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(auth.role(), '') IN ('anon', 'authenticated');
$$;

CREATE OR REPLACE FUNCTION public.check_profile_update_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (OLD.role IS DISTINCT FROM NEW.role OR OLD.business_id IS DISTINCT FROM NEW.business_id)
     AND COALESCE(current_setting('app.bypass_profile_guard', true), 'off') <> 'on'
     AND public.request_is_end_user()
     AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'No tiene permisos para modificar el rol o la empresa asociada del perfil.';
  END IF;
  IF OLD.email IS DISTINCT FROM NEW.email
     AND public.request_is_end_user()
     AND NOT public.is_superadmin(auth.uid()) THEN
    NEW.email := OLD.email;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_business_admin_fields()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (OLD.plan IS DISTINCT FROM NEW.plan OR OLD.status IS DISTINCT FROM NEW.status)
     AND public.request_is_end_user()
     AND NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'Solo el súper administrador puede cambiar el plan o el estado del negocio';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_profile_update_privileges() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.guard_business_admin_fields() FROM PUBLIC, anon, authenticated;
