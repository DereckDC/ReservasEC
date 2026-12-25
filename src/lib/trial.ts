import type { Business } from '../types';

const DAY = 86400000;
const ECUADOR_OFFSET = 5 * 3600_000; // UTC-5, sin horario de verano

export const TRIAL_PRESETS = [15, 30, 45];
export const MAX_TRIAL_DAYS = 365;

/** Fecha (YYYY-MM-DD) en Ecuador de un instante. */
export const ecuadorDate = (value: string | number) => new Date(new Date(value).getTime() - ECUADOR_OFFSET).toISOString().slice(0, 10);

/** Último segundo de ese día en Ecuador. */
export const endOfEcuadorDay = (date: string) => `${date}T23:59:59-05:00`;

/** Suma días a la prueba: desde su fin si sigue vigente, o desde hoy si ya terminó o nunca tuvo. */
export function extendTrialDate(trialEndsAt: string | null | undefined, days: number, now = Date.now()): string {
  const current = trialEndsAt ? Date.parse(trialEndsAt) : 0;
  return ecuadorDate(Math.max(current, now) + days * DAY);
}

/** Un plan activo no se convierte en prueba: perdería los días pagados. */
export const canExtendTrial = (business: Pick<Business, 'subscription_status' | 'current_period_end'>, now = Date.now()) =>
  (business.subscription_status || 'active') !== 'active' ||
  Boolean(business.current_period_end && Date.parse(business.current_period_end) < now);
