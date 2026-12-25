import type { Appointment, AppointmentPaymentStatus, AppointmentStatus, BalancePaymentMethod } from '../types';

export const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  awaiting_payment: 'Pendiente de pago',
  reserved: 'Confirmada',
  confirmed: 'Confirmada',
  attended: 'Atendida',
  completed: 'Atendida',
  cancelled: 'Cancelada',
  no_show: 'No asistió',
  expired: 'Expirada',
};

export const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-300 border-amber-500/30',
  awaiting_payment: 'bg-sky-500/10 text-sky-300 border-sky-500/30',
  reserved: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  confirmed: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  attended: 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30',
  completed: 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30',
  cancelled: 'bg-red-500/10 text-red-300 border-red-500/30',
  no_show: 'bg-orange-500/10 text-orange-300 border-orange-500/30',
  expired: 'bg-slate-500/10 text-slate-400 border-slate-500/30',
};

export const PAYMENT_STATUS_LABELS: Record<AppointmentPaymentStatus, string> = {
  not_required: 'Pago en el local',
  pending: 'Pago pendiente',
  deposit_paid: 'Abono pagado · saldo pendiente',
  paid: 'Pagado',
  refunded: 'Reembolsado',
  failed: 'Pago fallido',
};

export const BALANCE_METHOD_LABELS: Record<BalancePaymentMethod, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta en el local',
  online: 'En línea',
};

/** Lo que se cobra de verdad por un valor de la cita: suma el IVA si el precio no lo incluye. */
export const withTax = (amount: number | string | null | undefined, apt: Pick<Appointment, 'tax_rate_added'>) => {
  // En centavos y con la misma cuenta que computePayphoneAmounts: lo mostrado es exactamente lo cobrado
  const cents = Math.round(Number(amount || 0) * 100);
  return (cents + Math.round((cents * Number(apt.tax_rate_added || 0)) / 100)) / 100;
};

/** Saldo que falta cobrar de una cita con abono, IVA incluido (0 si no hay saldo pendiente). */
export const balanceDue = (apt: Pick<Appointment, 'payment_status' | 'price_at_booking' | 'amount_due' | 'tax_rate_added'>) => {
  if (apt.payment_status !== 'deposit_paid') return 0;
  return Math.max(withTax(Number(apt.price_at_booking || 0) - Number(apt.amount_due || 0), apt), 0);
};

/** Horas tras el pago en las que el cliente puede cancelar y pedir reembolso. */
export const REFUND_WINDOW_HOURS = 24;

/** Aviso que se muestra al cliente antes de pagar o cancelar. */
export const NO_REFUND_NOTICE = `Reembolso solo si cancelas dentro de las ${REFUND_WINDOW_HOURS} h siguientes a tu pago; pasado ese plazo, el pago o abono no se devuelve.`;

export const statusLabel = (status: AppointmentStatus | string) => STATUS_LABELS[status] || status;

/** Siempre dólares (USD), con punto decimal: "$1,234.50". */
export const money = (value: number | string | null | undefined) =>
  `$${Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Fecha local en formato YYYY-MM-DD (sin desfase UTC). */
export const toLocalDateString = (date: Date) => {
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 10);
};

export const addDays = (date: Date, days: number) => {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
};

export const formatDateLong = (isoDate: string) => {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
};

/** Variación porcentual entre dos valores (null si no hay base de comparación). */
export const percentChange = (current: number, previous: number): number | null => {
  if (!previous) return current ? null : 0;
  return ((current - previous) / previous) * 100;
};

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
