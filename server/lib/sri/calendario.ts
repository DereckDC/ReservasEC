/**
 * Calendario de declaraciones de IVA (formulario 104) según el noveno dígito del RUC.
 * - Régimen general: mensual, vence en el mes siguiente.
 * - RIMPE emprendedor: semestral (ene–jun se declara en julio; jul–dic en enero).
 * - RIMPE negocio popular: no declara IVA (solo renta anual con cuota fija).
 * Si el día cae en fin de semana, se traslada al lunes siguiente (no contempla feriados).
 */
import type { Regimen } from './factura.js';

const DIA_POR_NOVENO_DIGITO: Record<string, number> = {
  '1': 10, '2': 12, '3': 14, '4': 16, '5': 18, '6': 20, '7': 22, '8': 24, '9': 26, '0': 28,
};

export interface PeriodoDeclaracion {
  key: string; // 2026-11 o 2026-S2
  label: string;
  from: string; // YYYY-MM-DD
  to: string;
  dueDate: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function frecuenciaDeclaracion(regimen: Regimen): 'mensual' | 'semestral' | 'ninguna' {
  if (regimen === 'rimpe_emprendedor') return 'semestral';
  if (regimen === 'rimpe_negocio_popular') return 'ninguna';
  return 'mensual';
}

/** Fecha de vencimiento dentro de un mes dado, según el noveno dígito del RUC. */
export function fechaVencimiento(ruc: string, year: number, month: number): string {
  const dia = DIA_POR_NOVENO_DIGITO[ruc?.[8] ?? '0'] ?? 28;
  const date = new Date(Date.UTC(year, month - 1, dia));
  const weekday = date.getUTCDay();
  if (weekday === 6) date.setUTCDate(date.getUTCDate() + 2);
  if (weekday === 0) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Periodos a declarar desde `desde` hasta el último periodo cerrado o en curso respecto a `hoy`.
 * Incluye el periodo en curso para que el dueño vea cómo va acumulando.
 */
export function periodosDeclaracion(ruc: string, regimen: Regimen, hoy: Date, cantidad = 6): PeriodoDeclaracion[] {
  const frecuencia = frecuenciaDeclaracion(regimen);
  if (frecuencia === 'ninguna') return [];
  const periodos: PeriodoDeclaracion[] = [];
  const y0 = hoy.getUTCFullYear();
  const m0 = hoy.getUTCMonth() + 1;

  if (frecuencia === 'mensual') {
    for (let i = 0; i < cantidad; i++) {
      const date = new Date(Date.UTC(y0, m0 - 1 - i, 1));
      const y = date.getUTCFullYear();
      const m = date.getUTCMonth() + 1;
      const next = new Date(Date.UTC(y, m, 1));
      periodos.push({
        key: `${y}-${pad(m)}`,
        label: `${MESES[m - 1]} ${y}`,
        from: iso(y, m, 1),
        to: iso(y, m, lastDay(y, m)),
        dueDate: fechaVencimiento(ruc, next.getUTCFullYear(), next.getUTCMonth() + 1),
      });
    }
    return periodos;
  }

  // Semestral
  let y = y0;
  let s = m0 <= 6 ? 1 : 2;
  for (let i = 0; i < Math.max(2, Math.ceil(cantidad / 3)); i++) {
    periodos.push({
      key: `${y}-S${s}`,
      label: s === 1 ? `enero–junio ${y}` : `julio–diciembre ${y}`,
      from: s === 1 ? iso(y, 1, 1) : iso(y, 7, 1),
      to: s === 1 ? iso(y, 6, 30) : iso(y, 12, 31),
      dueDate: s === 1 ? fechaVencimiento(ruc, y, 7) : fechaVencimiento(ruc, y + 1, 1),
    });
    if (s === 2) s = 1;
    else {
      s = 2;
      y -= 1;
    }
  }
  return periodos;
}

/**
 * Casilleros de referencia del formulario 104 (ventas). Son una guía para el dueño o su contador:
 * 401 = ventas locales gravadas con tarifa distinta de 0 % (base), 411 = valor neto, 421 = impuesto generado;
 * 403/413 = ventas locales tarifa 0 % sin derecho a crédito tributario.
 */
export function casilleros104(summary: { subtotal_iva: number; subtotal_0: number; iva: number }) {
  return [
    { casillero: '401', descripcion: 'Ventas locales gravadas con tarifa diferente de 0 % (valor bruto)', valor: Number(summary.subtotal_iva) },
    { casillero: '411', descripcion: 'Ventas locales gravadas con tarifa diferente de 0 % (valor neto)', valor: Number(summary.subtotal_iva) },
    { casillero: '421', descripcion: 'Impuesto generado (IVA)', valor: Number(summary.iva) },
    { casillero: '403', descripcion: 'Ventas locales tarifa 0 % sin derecho a crédito tributario (bruto)', valor: Number(summary.subtotal_0) },
    { casillero: '413', descripcion: 'Ventas locales tarifa 0 % sin derecho a crédito tributario (neto)', valor: Number(summary.subtotal_0) },
  ];
}
