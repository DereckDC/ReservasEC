import { describe, expect, it } from 'vitest';
import { money, percentChange, slugify, statusLabel, toLocalDateString } from '../src/lib/format';

describe('utilidades de formato', () => {
  it('slugify genera slugs válidos para la URL del negocio', () => {
    expect(slugify('Barbería Central')).toBe('barberia-central');
    expect(slugify('  Spa & Estética ÑUÑOA!! ')).toBe('spa-estetica-nunoa');
    expect(slugify('---')).toBe('');
  });

  it('percentChange compara contra el periodo anterior', () => {
    expect(percentChange(150, 100)).toBe(50);
    expect(percentChange(50, 100)).toBe(-50);
    expect(percentChange(0, 0)).toBe(0);
    expect(percentChange(10, 0)).toBeNull();
  });

  it('statusLabel traduce estados, incluidos los heredados', () => {
    expect(statusLabel('awaiting_payment')).toBe('Pendiente de pago');
    expect(statusLabel('confirmed')).toBe('Confirmada');
    expect(statusLabel('no_show')).toBe('No asistió');
  });

  it('toLocalDateString no se desfasa por zona horaria', () => {
    expect(toLocalDateString(new Date(2026, 0, 31, 23, 30))).toBe('2026-01-31');
  });
});

describe('saldo pendiente de citas con abono', () => {
  it('calcula lo que falta pagar solo cuando hay abono', async () => {
    const { balanceDue } = await import('../src/lib/format');
    expect(balanceDue({ payment_status: 'deposit_paid', price_at_booking: 18, amount_paid: 9 })).toBe(9);
    expect(balanceDue({ payment_status: 'deposit_paid', price_at_booking: 25, amount_paid: 12.5 })).toBe(12.5);
    expect(balanceDue({ payment_status: 'paid', price_at_booking: 18, amount_paid: 18 })).toBe(0);
    expect(balanceDue({ payment_status: 'not_required', price_at_booking: 18 })).toBe(0);
  });
});

describe('moneda', () => {
  it('siempre muestra dólares con punto decimal', () => {
    expect(money(18)).toBe('$18.00');
    expect(money('9.5')).toBe('$9.50');
    expect(money(1234.5)).toBe('$1,234.50');
    expect(money(null)).toBe('$0.00');
  });
});
