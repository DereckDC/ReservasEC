-- =====================================================================
-- 0005 · FASE 4: MÉTRICAS CALCULADAS EN LA BASE DE DATOS
-- business_metrics: KPIs del negocio con comparación contra el periodo anterior
-- platform_metrics: visión global para el súper administrador
-- =====================================================================

CREATE OR REPLACE FUNCTION public.business_metrics(
  p_business_id     UUID,
  p_from            DATE,
  p_to              DATE,
  p_professional_id UUID DEFAULT NULL,
  p_service_id      UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_days      INT;
  v_prev_from DATE;
  v_prev_to   DATE;
  v_result    JSONB;
BEGIN
  IF NOT public.is_business_staff(auth.uid(), p_business_id) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;
  IF p_to < p_from THEN
    RAISE EXCEPTION 'Rango de fechas inválido';
  END IF;
  IF p_to - p_from > 731 THEN
    RAISE EXCEPTION 'El rango máximo es de 2 años';
  END IF;

  v_days := p_to - p_from + 1;
  v_prev_to := p_from - 1;
  v_prev_from := p_from - v_days;

  WITH base AS (
    SELECT a.id, a.client_id, a.service_id, a.professional_id, a.appointment_date, a.start_time, a.end_time,
           a.status, a.source,
           COALESCE(a.price_at_booking, s.price) AS price,
           s.name AS service_name, pr.name AS professional_name,
           EXTRACT(EPOCH FROM (a.end_time - a.start_time)) / 60.0 AS minutes,
           CASE WHEN a.appointment_date BETWEEN p_from AND p_to THEN 'cur' ELSE 'prev' END AS period
    FROM public.appointments a
    JOIN public.services s ON s.id = a.service_id
    JOIN public.professionals pr ON pr.id = a.professional_id
    WHERE a.business_id = p_business_id
      AND a.appointment_date BETWEEN v_prev_from AND p_to
      AND a.status <> 'expired'
      AND (p_professional_id IS NULL OR a.professional_id = p_professional_id)
      AND (p_service_id IS NULL OR a.service_id = p_service_id)
  ),
  pays AS (
    SELECT p.amount_cents, p.status, a.appointment_date,
           CASE WHEN a.appointment_date BETWEEN p_from AND p_to THEN 'cur' ELSE 'prev' END AS period
    FROM public.payments p
    JOIN public.appointments a ON a.id = p.appointment_id
    WHERE p.business_id = p_business_id
      AND p.status = 'approved'
      AND a.appointment_date BETWEEN v_prev_from AND p_to
      AND (p_professional_id IS NULL OR a.professional_id = p_professional_id)
      AND (p_service_id IS NULL OR a.service_id = p_service_id)
  ),
  capacity AS (
    SELECT COALESCE(SUM(
             EXTRACT(EPOCH FROM (pr.work_end_time - pr.work_start_time)) / 60.0
             - COALESCE(EXTRACT(EPOCH FROM (pr.break_end - pr.break_start)) / 60.0, 0)
           ), 0) AS minutes
    FROM public.professionals pr
    CROSS JOIN generate_series(p_from, p_to, INTERVAL '1 day') AS d
    WHERE pr.business_id = p_business_id
      AND pr.is_active
      AND (p_professional_id IS NULL OR pr.id = p_professional_id)
      AND EXTRACT(ISODOW FROM d)::INT = ANY (pr.work_days)
      AND NOT EXISTS (
        SELECT 1 FROM public.business_closures c
        WHERE c.business_id = p_business_id AND c.closure_date = d::DATE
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
    FROM base b
    GROUP BY b.period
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
        WHERE b.period = 'cur'
          AND NOT EXISTS (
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
      FROM public.reviews r
      WHERE r.business_id = p_business_id AND r.created_at::DATE BETWEEN p_from AND p_to
    ),
    'daily', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'date', d.day::DATE,
        'appointments', COALESCE(x.total, 0),
        'attended', COALESCE(x.attended, 0),
        'cancelled', COALESCE(x.cancelled, 0),
        'revenue', COALESCE(x.revenue, 0)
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
        FROM base WHERE period = 'cur'
        GROUP BY professional_id, professional_name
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
GRANT EXECUTE ON FUNCTION public.business_metrics(UUID, DATE, DATE, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.platform_metrics()
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT public.is_superadmin(auth.uid()) THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  SELECT jsonb_build_object(
    'businesses', (SELECT COUNT(*) FROM public.businesses),
    'active_businesses', (SELECT COUNT(*) FROM public.businesses WHERE status = 'active' AND is_visible),
    'users', (SELECT COUNT(*) FROM public.profiles),
    'clients', (SELECT COUNT(*) FROM public.profiles WHERE role = 'client'),
    'appointments', (SELECT COUNT(*) FROM public.appointments WHERE status <> 'expired'),
    'attended', (SELECT COUNT(*) FROM public.appointments WHERE status = 'attended'),
    'revenue_attended', (SELECT COALESCE(SUM(price_at_booking), 0) FROM public.appointments WHERE status = 'attended'),
    'revenue_collected', (SELECT COALESCE(SUM(amount_cents), 0) / 100.0 FROM public.payments WHERE status = 'approved'),
    'plans', (
      SELECT COALESCE(jsonb_object_agg(plan, c), '{}'::JSONB)
      FROM (SELECT plan, COUNT(*) AS c FROM public.businesses GROUP BY plan) t
    ),
    'monthly', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'month', to_char(m.month, 'YYYY-MM'),
        'appointments', (SELECT COUNT(*) FROM public.appointments a
                         WHERE date_trunc('month', a.appointment_date) = m.month AND a.status <> 'expired'),
        'new_businesses', (SELECT COUNT(*) FROM public.businesses b WHERE date_trunc('month', b.created_at) = m.month),
        'new_users', (SELECT COUNT(*) FROM public.profiles p WHERE date_trunc('month', p.created_at) = m.month),
        'revenue', (SELECT COALESCE(SUM(a.price_at_booking), 0) FROM public.appointments a
                    WHERE date_trunc('month', a.appointment_date) = m.month AND a.status = 'attended')
      ) ORDER BY m.month), '[]'::JSONB)
      FROM generate_series(date_trunc('month', NOW()) - INTERVAL '11 months', date_trunc('month', NOW()), INTERVAL '1 month') AS m(month)
    ),
    'top_businesses', (
      SELECT COALESCE(jsonb_agg(t ORDER BY t.appointments DESC), '[]'::JSONB) FROM (
        SELECT b.id, b.name, b.slug, b.plan, COUNT(a.id) AS appointments,
               COALESCE(SUM(a.price_at_booking) FILTER (WHERE a.status = 'attended'), 0) AS revenue
        FROM public.businesses b
        LEFT JOIN public.appointments a ON a.business_id = b.id
          AND a.appointment_date >= (NOW() - INTERVAL '30 days')::DATE AND a.status <> 'expired'
        GROUP BY b.id
        ORDER BY COUNT(a.id) DESC
        LIMIT 10
      ) t
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;
GRANT EXECUTE ON FUNCTION public.platform_metrics() TO authenticated;
