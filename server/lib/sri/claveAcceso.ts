/**
 * Clave de acceso SRI (49 dígitos) — Ficha técnica de comprobantes electrónicos, esquema offline.
 * fecha(ddmmaaaa) + tipoComprobante(2) + RUC(13) + ambiente(1) + serie(6) + secuencial(9)
 * + código numérico(8) + tipoEmisión(1) + dígito verificador módulo 11 (1)
 */
import { randomInt } from 'node:crypto';

export function modulo11(digitos: string): number {
  let factor = 2;
  let suma = 0;
  for (let i = digitos.length - 1; i >= 0; i--) {
    suma += Number(digitos[i]) * factor;
    factor = factor === 7 ? 2 : factor + 1;
  }
  const resultado = 11 - (suma % 11);
  if (resultado === 11) return 0;
  if (resultado === 10) return 1;
  return resultado;
}

export interface ClaveAccesoInput {
  fechaEmision: string; // YYYY-MM-DD
  tipoComprobante: string; // '01' factura
  ruc: string;
  ambiente: '1' | '2';
  estab: string;
  ptoEmi: string;
  secuencial: number;
  codigoNumerico?: string;
  tipoEmision?: '1';
}

export function generarClaveAcceso(input: ClaveAccesoInput): string {
  const [y, m, d] = input.fechaEmision.split('-');
  const codigo = input.codigoNumerico ?? String(randomInt(0, 100_000_000)).padStart(8, '0');
  const base =
    `${d}${m}${y}` +
    input.tipoComprobante.padStart(2, '0') +
    input.ruc +
    input.ambiente +
    input.estab +
    input.ptoEmi +
    String(input.secuencial).padStart(9, '0') +
    codigo +
    (input.tipoEmision ?? '1');
  if (!/^\d{48}$/.test(base)) {
    throw new Error('Datos inválidos para generar la clave de acceso');
  }
  return base + modulo11(base);
}

export function validarClaveAcceso(clave: string): boolean {
  return /^\d{49}$/.test(clave) && modulo11(clave.slice(0, 48)) === Number(clave[48]);
}
