import { describe, expect, it } from 'vitest';
import { computePayphoneAmounts, generateClientTransactionId, isApproved } from '../server/lib/payphone';

describe('computePayphoneAmounts', () => {
  it('sin IVA: todo el monto va en amountWithoutTax', () => {
    expect(computePayphoneAmounts(2500, 0, true)).toEqual({ amount: 2500, amountWithoutTax: 2500, amountWithTax: 0, tax: 0 });
  });

  it('precio con IVA incluido (15%): separa base e impuesto y la suma cuadra', () => {
    const r = computePayphoneAmounts(2500, 15, true);
    expect(r.amount).toBe(2500);
    expect(r.amountWithTax).toBe(2174);
    expect(r.tax).toBe(326);
    // Regla de PayPhone: amount = amountWithoutTax + amountWithTax + tax (+ service + tip)
    expect(r.amountWithoutTax + r.amountWithTax + r.tax).toBe(r.amount);
  });

  it('precio sin IVA: el impuesto se suma al total', () => {
    const r = computePayphoneAmounts(1000, 15, false);
    expect(r).toEqual({ amount: 1150, amountWithoutTax: 0, amountWithTax: 1000, tax: 150 });
  });

  it('la suma siempre cuadra para montos arbitrarios', () => {
    for (const cents of [1, 99, 101, 333, 1999, 12345, 99999]) {
      for (const rate of [0, 12, 15]) {
        for (const includes of [true, false]) {
          const r = computePayphoneAmounts(cents, rate, includes);
          expect(r.amountWithoutTax + r.amountWithTax + r.tax).toBe(r.amount);
          expect(Number.isInteger(r.tax)).toBe(true);
        }
      }
    }
  });

  it('rechaza montos no enteros o no positivos', () => {
    expect(() => computePayphoneAmounts(0, 15, true)).toThrow();
    expect(() => computePayphoneAmounts(10.5, 15, true)).toThrow();
  });
});

describe('generateClientTransactionId', () => {
  it('respeta el máximo de 50 caracteres y es único', () => {
    const ids = new Set(Array.from({ length: 200 }, () => generateClientTransactionId()));
    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id.length).toBeLessThanOrEqual(50);
      expect(id).toMatch(/^RE[0-9A-Z]+$/);
    }
  });
});

describe('isApproved', () => {
  it('solo statusCode 3 + Approved es aprobado', () => {
    expect(isApproved({ statusCode: 3, transactionStatus: 'Approved' })).toBe(true);
    expect(isApproved({ statusCode: 2, transactionStatus: 'Canceled' })).toBe(false);
    expect(isApproved({ statusCode: 3, transactionStatus: 'Canceled' })).toBe(false);
  });
});

describe('normalizeCardBrand', () => {
  it('quita la marca repetida y marca las tarjetas de prueba', async () => {
    const { normalizeCardBrand } = await import('../server/lib/payphone');
    expect(normalizeCardBrand('PayPhone PayPhone', 'Test')).toBe('PayPhone (prueba)');
    expect(normalizeCardBrand('Visa', 'Credit')).toBe('Visa');
    expect(normalizeCardBrand(null, null)).toBeNull();
    expect(normalizeCardBrand('', 'Test')).toBe('Tarjeta de prueba');
  });
});
