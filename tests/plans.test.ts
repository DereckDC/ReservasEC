import { describe, expect, it } from 'vitest';
import { planQuote } from '../src/content/landing';
import { computePayphoneAmounts } from '../server/lib/payphone';

describe('planQuote', () => {
  it('mensual con profesionales adicionales', () => {
    const q = planQuote('esencial', 'monthly', 2);
    expect(q.base).toBe(25);
    expect(q.addon).toBe(10);
    expect(q.subtotal).toBe(35);
  });

  it('anual = 10 meses, también para los adicionales', () => {
    const q = planQuote('profesional', 'annual', 1);
    expect(q.base).toBe(390);
    expect(q.addon).toBe(50);
    expect(q.subtotal).toBe(440);
  });

  it('premium ignora profesionales adicionales', () => {
    const q = planQuote('premium', 'monthly', 5);
    expect(q.extra).toBe(0);
    expect(q.subtotal).toBe(65);
  });

  it('el IVA se suma al precio publicado', () => {
    const a = computePayphoneAmounts(Math.round(planQuote('profesional', 'monthly').subtotal * 100), 15, false);
    expect(a.amount).toBe(4485);
    expect(a.tax).toBe(585);
    expect(a.amountWithTax).toBe(3900);
  });
});
