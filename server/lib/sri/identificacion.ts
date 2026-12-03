/**
 * Validación de identificaciones ecuatorianas (cédula y RUC) y tipos de comprador del SRI.
 * Tipos SRI: 04 RUC · 05 cédula · 06 pasaporte · 07 consumidor final
 */
export type TipoIdentificacion = '04' | '05' | '06' | '07';

export const CONSUMIDOR_FINAL = { tipo: '07' as const, id: '9999999999999', nombre: 'CONSUMIDOR FINAL' };
/** Monto máximo que el SRI permite facturar a "consumidor final" sin identificar al comprador. */
export const LIMITE_CONSUMIDOR_FINAL = 50;

const provinciaValida = (dos: number) => (dos >= 1 && dos <= 24) || dos === 30;

export function validarCedula(cedula: string): boolean {
  if (!/^\d{10}$/.test(cedula)) return false;
  if (!provinciaValida(Number(cedula.slice(0, 2)))) return false;
  if (Number(cedula[2]) >= 6) return false;
  const coef = [2, 1, 2, 1, 2, 1, 2, 1, 2];
  const suma = coef.reduce((acc, c, i) => {
    let p = Number(cedula[i]) * c;
    if (p >= 10) p -= 9;
    return acc + p;
  }, 0);
  const verificador = (10 - (suma % 10)) % 10;
  return verificador === Number(cedula[9]);
}

/**
 * RUC: 13 dígitos. Persona natural = cédula válida + establecimiento (001…).
 * Sociedades (9) y entidades públicas (6): se valida formato y provincia; el SRI emite
 * RUC de sociedades que no siempre cumplen el antiguo dígito verificador módulo 11.
 */
export function validarRuc(ruc: string): boolean {
  if (!/^\d{13}$/.test(ruc)) return false;
  if (!provinciaValida(Number(ruc.slice(0, 2)))) return false;
  const tercero = Number(ruc[2]);
  if (tercero < 6) return validarCedula(ruc.slice(0, 10)) && ruc.slice(10) !== '000';
  if (tercero === 6) return ruc.slice(9) !== '0000';
  if (tercero === 9) return ruc.slice(10) !== '000';
  return false;
}

export function validarIdentificacion(tipo: TipoIdentificacion, id: string): string | null {
  const valor = (id || '').trim();
  switch (tipo) {
    case '05':
      return validarCedula(valor) ? null : 'La cédula no es válida';
    case '04':
      return validarRuc(valor) ? null : 'El RUC no es válido';
    case '06':
      return /^[A-Za-z0-9]{3,20}$/.test(valor) ? null : 'El pasaporte no es válido';
    case '07':
      return valor === CONSUMIDOR_FINAL.id ? null : 'Consumidor final debe ser 9999999999999';
    default:
      return 'Tipo de identificación no válido';
  }
}

/** Deduce el tipo SRI a partir del número (13 dígitos RUC, 10 cédula, otro pasaporte). */
export function detectarTipo(id: string): TipoIdentificacion {
  const v = (id || '').trim();
  if (v === CONSUMIDOR_FINAL.id) return '07';
  if (/^\d{13}$/.test(v)) return '04';
  if (/^\d{10}$/.test(v)) return '05';
  return '06';
}
