-- Un plan pagado deja de operar 3 días después de su vencimiento aunque la tarea diaria
-- (expire_overdue_subscriptions) todavía no haya pasado su estado a past_due.
CREATE OR REPLACE FUNCTION public.business_is_operational(p_business_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.businesses b
    WHERE b.id = p_business_id
      AND b.status = 'active'
      AND (
        (b.subscription_status = 'active'
          AND (b.current_period_end IS NULL OR b.current_period_end > NOW() - INTERVAL '3 days'))
        OR (b.subscription_status = 'trialing' AND COALESCE(b.trial_ends_at, NOW()) > NOW())
      )
  );
$function$;
