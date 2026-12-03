/**
 * Generación del XML de factura electrónica (versión 1.1.0) del SRI.
 * El XML se arma ya en forma canónica (sin etiquetas autocerradas, solo se escapan & < >)
 * para que los digests de la firma XAdES-BES coincidan con la canonicalización C14N.
 */
import type { TipoIdentificacion } from './identificacion.js';

/** Código de porcentaje de IVA según la tabla 17 de la ficha técnica. */
export const CODIGO_PORCENTAJE_IVA: Record<number, string> = {
  0: '0',
  12: '2',
  14: '3',
  15: '4',
  5: '5',
  13: '10',
  8: '8',
};

export type Regimen = 'general' | 'rimpe_emprendedor' | 'rimpe_negocio_popular';

export interface Emisor {
  ruc: string;
  razonSocial: string;
  nombreComercial?: string | null;
  dirMatriz: string;
  dirEstablecimiento?: string | null;
  estab: string;
  ptoEmi: string;
  ambiente: '1' | '2';
  obligadoContabilidad: boolean;
  contribuyenteEspecial?: string | null;
  agenteRetencion?: string | null;
  regimen: Regimen;
}

export interface Comprador {
  tipo: TipoIdentificacion;
  identificacion: string;
  razonSocial: string;
  direccion?: string | null;
  email?: string | null;
  telefono?: string | null;
}

export interface ItemFactura {
  codigo: string;
  descripcion: string;
  cantidad: number;
  /** Precio unitario final (con o sin IVA según pricesIncludeTax) */
  precio: number;
}

export interface TotalesFactura {
  items: (ItemFactura & { precioUnitario: number; subtotal: number; iva: number })[];
  subtotalIva: number;
  subtotal0: number;
  iva: number;
  total: number;
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const fmt = (n: number) => round2(n).toFixed(2);

/** Calcula bases e IVA. Si los precios incluyen IVA, se separa la base imponible. */
export function calcularTotales(items: ItemFactura[], ivaRate: number, pricesIncludeTax: boolean): TotalesFactura {
  const rate = Number(ivaRate) || 0;
  const detalle = items.map((item) => {
    const bruto = round2(item.precio * item.cantidad);
    const subtotal = rate > 0 && pricesIncludeTax ? round2(bruto / (1 + rate / 100)) : bruto;
    const iva = rate > 0 ? (pricesIncludeTax ? round2(bruto - subtotal) : round2((subtotal * rate) / 100)) : 0;
    return { ...item, precioUnitario: round2(subtotal / item.cantidad), subtotal, iva };
  });
  const base = round2(detalle.reduce((acc, d) => acc + d.subtotal, 0));
  const iva = round2(detalle.reduce((acc, d) => acc + d.iva, 0));
  return {
    items: detalle,
    subtotalIva: rate > 0 ? base : 0,
    subtotal0: rate > 0 ? 0 : base,
    iva,
    total: round2(base + iva),
  };
}

/** Escapa texto según C14N (solo &, <, >) y normaliza espacios. */
export function xmlText(value: unknown, max = 300): string {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const tag = (name: string, value: string) => `<${name}>${value}</${name}>`;

export interface FacturaInput {
  emisor: Emisor;
  comprador: Comprador;
  claveAcceso: string;
  secuencial: number;
  fechaEmision: string; // YYYY-MM-DD
  ivaRate: number;
  totales: TotalesFactura;
  formaPago: string; // 01 sin sistema financiero · 16 débito · 19 crédito · 20 otros con sistema financiero
  infoAdicional?: Record<string, string | null | undefined>;
}

export function construirFacturaXml(input: FacturaInput): string {
  const { emisor, comprador, totales } = input;
  const [y, m, d] = input.fechaEmision.split('-');
  const codPorcentaje = CODIGO_PORCENTAJE_IVA[Number(input.ivaRate)];
  if (codPorcentaje === undefined) throw new Error(`Tarifa de IVA no soportada: ${input.ivaRate}`);

  const rimpe =
    emisor.regimen === 'rimpe_emprendedor'
      ? 'CONTRIBUYENTE RÉGIMEN RIMPE'
      : emisor.regimen === 'rimpe_negocio_popular'
        ? 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE'
        : null;

  const infoTributaria =
    '<infoTributaria>' +
    tag('ambiente', emisor.ambiente) +
    tag('tipoEmision', '1') +
    tag('razonSocial', xmlText(emisor.razonSocial)) +
    (emisor.nombreComercial ? tag('nombreComercial', xmlText(emisor.nombreComercial)) : '') +
    tag('ruc', emisor.ruc) +
    tag('claveAcceso', input.claveAcceso) +
    tag('codDoc', '01') +
    tag('estab', emisor.estab) +
    tag('ptoEmi', emisor.ptoEmi) +
    tag('secuencial', String(input.secuencial).padStart(9, '0')) +
    tag('dirMatriz', xmlText(emisor.dirMatriz)) +
    (emisor.agenteRetencion ? tag('agenteRetencion', xmlText(emisor.agenteRetencion, 8)) : '') +
    (rimpe ? tag('contribuyenteRimpe', rimpe) : '') +
    '</infoTributaria>';

  const base = input.ivaRate > 0 ? totales.subtotalIva : totales.subtotal0;
  const infoFactura =
    '<infoFactura>' +
    tag('fechaEmision', `${d}/${m}/${y}`) +
    tag('dirEstablecimiento', xmlText(emisor.dirEstablecimiento || emisor.dirMatriz)) +
    (emisor.contribuyenteEspecial ? tag('contribuyenteEspecial', xmlText(emisor.contribuyenteEspecial, 13)) : '') +
    tag('obligadoContabilidad', emisor.obligadoContabilidad ? 'SI' : 'NO') +
    tag('tipoIdentificacionComprador', comprador.tipo) +
    tag('razonSocialComprador', xmlText(comprador.razonSocial)) +
    tag('identificacionComprador', xmlText(comprador.identificacion, 20)) +
    (comprador.direccion ? tag('direccionComprador', xmlText(comprador.direccion)) : '') +
    tag('totalSinImpuestos', fmt(totales.subtotalIva + totales.subtotal0)) +
    tag('totalDescuento', '0.00') +
    '<totalConImpuestos><totalImpuesto>' +
    tag('codigo', '2') +
    tag('codigoPorcentaje', codPorcentaje) +
    tag('baseImponible', fmt(base)) +
    tag('valor', fmt(totales.iva)) +
    '</totalImpuesto></totalConImpuestos>' +
    tag('propina', '0.00') +
    tag('importeTotal', fmt(totales.total)) +
    tag('moneda', 'DOLAR') +
    '<pagos><pago>' +
    tag('formaPago', input.formaPago) +
    tag('total', fmt(totales.total)) +
    '</pago></pagos>' +
    '</infoFactura>';

  const detalles =
    '<detalles>' +
    totales.items
      .map(
        (item) =>
          '<detalle>' +
          tag('codigoPrincipal', xmlText(item.codigo, 25)) +
          tag('descripcion', xmlText(item.descripcion)) +
          tag('cantidad', item.cantidad.toFixed(2)) +
          tag('precioUnitario', fmt(item.precioUnitario)) +
          tag('descuento', '0.00') +
          tag('precioTotalSinImpuesto', fmt(item.subtotal)) +
          '<impuestos><impuesto>' +
          tag('codigo', '2') +
          tag('codigoPorcentaje', codPorcentaje) +
          tag('tarifa', String(Number(input.ivaRate))) +
          tag('baseImponible', fmt(item.subtotal)) +
          tag('valor', fmt(item.iva)) +
          '</impuesto></impuestos>' +
          '</detalle>',
      )
      .join('') +
    '</detalles>';

  const adicionales = Object.entries(input.infoAdicional || {})
    .filter(([, v]) => v && String(v).trim())
    .slice(0, 15)
    .map(([k, v]) => `<campoAdicional nombre="${xmlText(k, 30)}">${xmlText(v)}</campoAdicional>`)
    .join('');

  return (
    '<?xml version="1.0" encoding="UTF-8"?>' +
    '<factura id="comprobante" version="1.1.0">' +
    infoTributaria +
    infoFactura +
    detalles +
    (adicionales ? `<infoAdicional>${adicionales}</infoAdicional>` : '') +
    '</factura>'
  );
}
