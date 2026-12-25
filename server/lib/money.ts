/**
 * Saldo de una cita con abono, SIN el IVA añadido (PayPhone lo suma al cobrar).
 * Se calcula sobre el precio y no sobre lo cobrado: lo cobrado puede incluir IVA.
 */
export const netBalance = (apt: { price_at_booking: number | string | null; amount_due: number | string | null }) =>
  Math.max(Math.round((Number(apt.price_at_booking || 0) - Number(apt.amount_due || 0)) * 100) / 100, 0);
