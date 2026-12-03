-- =====================================================================
-- Compatibilidad temporal con el frontend anterior a multisucursal.
-- Mientras producción no publique el código nuevo, estas firmas antiguas
-- reservan en la sucursal principal. Se pueden eliminar después del deploy.
-- =====================================================================

/** Sucursal principal (o la primera activa) del negocio. */
CREATE OR REPLACE FUNCTION public.main_branch_id(p_business_id UUID)
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id FROM public.branches
  WHERE business_id = p_business_id AND is_active
  ORDER BY is_main DESC, sort_order, created_at
  LIMIT 1;
$$;
GRANT EXECUTE ON FUNCTION public.main_branch_id(UUID) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.professional_main_branch_id(p_professional_id UUID)
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.main_branch_id(business_id) FROM public.professionals WHERE id = p_professional_id;
$$;
GRANT EXECUTE ON FUNCTION public.professional_main_branch_id(UUID) TO anon, authenticated;

/** Cualquier cita insertada sin sucursal queda en la principal. */
CREATE OR REPLACE FUNCTION public.appointments_default_branch()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.branch_id IS NULL THEN
    NEW.branch_id := public.main_branch_id(NEW.business_id);
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_appointments_default_branch ON public.appointments;
CREATE TRIGGER trg_appointments_default_branch BEFORE INSERT ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.appointments_default_branch();
REVOKE EXECUTE ON FUNCTION public.appointments_default_branch() FROM PUBLIC, anon, authenticated;

-- Firma antigua de horarios disponibles
CREATE OR REPLACE FUNCTION public.get_available_slots(p_professional_id UUID, p_service_id UUID, p_date DATE)
RETURNS TABLE(slot_start TEXT)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT s.slot_start
  FROM public.get_available_slots(
    p_professional_id, p_service_id, p_date,
    public.professional_main_branch_id(p_professional_id)
  ) s;
$$;
GRANT EXECUTE ON FUNCTION public.get_available_slots(UUID, UUID, DATE) TO anon, authenticated;

-- Firma antigua de reserva
CREATE OR REPLACE FUNCTION public.book_appointment(
  p_service_id      UUID,
  p_professional_id UUID,
  p_date            DATE,
  p_start_time      TEXT,
  p_notes           TEXT DEFAULT NULL,
  p_client_id       UUID DEFAULT NULL
)
RETURNS public.appointments
LANGUAGE sql SET search_path = public AS $$
  SELECT * FROM public.book_appointment(
    p_service_id, p_professional_id, p_date, p_start_time,
    public.professional_main_branch_id(p_professional_id),
    p_notes, p_client_id
  );
$$;
GRANT EXECUTE ON FUNCTION public.book_appointment(UUID, UUID, DATE, TEXT, TEXT, UUID) TO authenticated;

-- Helper interno: no expuesto a visitantes anónimos
REVOKE EXECUTE ON FUNCTION public.can_access_appointment(UUID, UUID, UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_appointment(UUID, UUID, UUID, UUID) TO authenticated;
