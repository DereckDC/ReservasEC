import { describe, expect, it } from 'vitest';
import { percentChange, slugify, statusLabel, toLocalDateString } from '../src/lib/format';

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
