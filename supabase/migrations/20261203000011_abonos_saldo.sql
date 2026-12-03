-- =====================================================================
-- Abonos y saldo pendiente
-- * appointments.amount_paid: total cobrado (abonos en línea + saldo).
-- * El saldo (precio - pagado) se cobra en el local (efectivo, transferencia
--   o tarjeta) y el personal lo marca como pagado, o el cliente lo paga en
--   línea desde "Mis reservas" (payments.kind = 'balance').
-- * Abono por defecto: 50 %.
-- =====================================================================

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS balance_paid_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS balance_payment_method TEXT
    CHECK (balance_payment_method IN ('cash', 'transfer', 'card', 'online')),
  -- Sin FK a profiles: una segunda relación appointments→profiles rompe los embeds de PostgREST
  ADD COLUMN IF NOT EXISTS balance_marked_by UUID;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_kind_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_kind_check CHECK (kind IN ('deposit', 'full', 'balance'));

ALTER TABLE public.services ALTER COLUMN deposit_percent SET DEFAULT 50;

-- Lo ya cobrado en línea
UPDATE public.appointments a SET amount_paid = s.total
FROM (
  SELECT appointment_id, SUM(amount_cents) / 100.0 AS total
  FROM public.payments WHERE status = 'approved' GROUP BY appointment_id
) s
WHERE s.appointment_id = a.id;

-- ---------------------------------------------------------------------
-- Resultado de un pago en línea: suma lo cobrado y decide si quedó saldo
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_payment_result(
  p_client_transaction_id TEXT,
  p_approved BOOLEAN,
  p_provider_transaction_id BIGINT DEFAULT NULL,
  p_authorization_code TEXT DEFAULT NULL,
  p_card_brand TEXT DEFAULT NULL,
  p_last_digits TEXT DEFAULT NULL,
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
  v_status := CASE WHEN v_paid >= COALESCE(v_apt.price_at_booking, 0) THEN 'paid' ELSE 'deposit_paid' END;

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
REVOKE EXECUTE ON FUNCTION public.apply_payment_result(TEXT, BOOLEAN, BIGINT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- Reembolso: descuenta lo devuelto
-- ---------------------------------------------------------------------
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
    amount_paid = GREATEST(amount_paid - v_pay.amount_cents / 100.0, 0),
    status = CASE WHEN status IN ('pending', 'awaiting_payment', 'reserved') THEN 'cancelled' ELSE status END,
    cancelled_at = CASE WHEN status IN ('pending', 'awaiting_payment', 'reserved') THEN NOW() ELSE cancelled_at END,
    cancel_reason = COALESCE(cancel_reason, 'Pago reembolsado')
  WHERE id = v_pay.appointment_id;
  RETURN v_pay;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.mark_payment_refunded(TEXT) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- El personal (dueño, admin, admin de sucursal o el profesional de la cita)
-- registra que el cliente pagó el saldo en el local.
-- ---------------------------------------------------------------------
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
    amount_paid = GREATEST(price_at_booking, amount_paid),
    balance_paid_at = NOW(),
    balance_payment_method = p_method,
    balance_marked_by = v_uid
  WHERE id = p_appointment_id
  RETURNING * INTO v_apt;
  RETURN v_apt;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.mark_balance_paid(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_balance_paid(UUID, TEXT) TO authenticated;
