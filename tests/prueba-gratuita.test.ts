import { describe, expect, it } from 'vitest';
import { canExtendTrial, ecuadorDate, endOfEcuadorDay, extendTrialDate } from '../src/lib/trial';

const now = Date.parse('2026-12-25T15:00:00Z');

describe('días de prueba que da el superadmin', () => {
  it('suma a una prueba vigente: 28 dic + 15, 30 y 45 días', () => {
    const end = '2026-12-28T20:14:00Z';
    expect([15, 30, 45].map((d) => extendTrialDate(end, d, now))).toEqual(['2027-01-12', '2027-01-27', '2027-02-11']);
  });

  it('si la prueba ya terminó o no existe, cuenta desde hoy', () => {
    expect(extendTrialDate('2026-11-01T00:00:00Z', 15, now)).toBe('2027-01-09');
    expect(extendTrialDate(null, 15, now)).toBe('2027-01-09');
  });

  it('se puede sumar varias veces sin ganar ni perder días', () => {
    const first = extendTrialDate('2026-12-28T20:14:00Z', 15, now);
    expect(extendTrialDate(endOfEcuadorDay(first), 15, now)).toBe('2027-01-27');
  });

  it('guardar una fecha y volver a leerla da el mismo día', () => {
    expect(ecuadorDate(endOfEcuadorDay('2027-01-12'))).toBe('2027-01-12');
  });

  it('no convierte en prueba un plan activo', () => {
    expect(canExtendTrial({ subscription_status: 'active', current_period_end: null }, now)).toBe(false);
    expect(canExtendTrial({ subscription_status: 'active', current_period_end: '2027-01-20T00:00:00Z' }, now)).toBe(false);
    for (const s of ['trialing', 'past_due', 'canceled'] as const) expect(canExtendTrial({ subscription_status: s }, now)).toBe(true);
  });
});
