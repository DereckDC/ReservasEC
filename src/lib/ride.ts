import { jsPDF } from 'jspdf';
import type { ElectronicInvoice, TaxSettings } from '../types';

const ID_TYPES: Record<string, string> = { '04': 'RUC', '05': 'Cédula', '06': 'Pasaporte', '07': 'Consumidor final' };
const FORMAS_PAGO: Record<string, string> = {
  '01': 'Sin utilización del sistema financiero',
  '16': 'Tarjeta de débito',
  '19': 'Tarjeta de crédito',
  '20': 'Otros con utilización del sistema financiero',
};

/**
 * RIDE: Representación Impresa del Documento Electrónico (PDF) de una factura.
 */
export function downloadRide(invoice: ElectronicInvoice, emisor: TaxSettings, businessName: string) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const left = 14;
  let y = 16;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.text(emisor.nombre_comercial || businessName, left, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  y += 6;
  doc.text(emisor.razon_social || '', left, y);
  y += 5;
  doc.text(`Dirección matriz: ${emisor.dir_matriz || ''}`, left, y);
  y += 5;
  doc.text(`Obligado a llevar contabilidad: ${emisor.obligado_contabilidad ? 'SI' : 'NO'}`, left, y);
  if (emisor.regimen === 'rimpe_emprendedor') {
    y += 5;
    doc.text('CONTRIBUYENTE RÉGIMEN RIMPE', left, y);
  }

  // Recuadro derecho
  const bx = 112;
  doc.setDrawColor(180);
  doc.roundedRect(bx, 10, 84, 52, 2, 2);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(`R.U.C.: ${emisor.ruc}`, bx + 4, 17);
  doc.setFontSize(13);
  doc.text('FACTURA', bx + 4, 24);
  doc.setFontSize(10);
  doc.text(`No. ${invoice.numero}`, bx + 4, 30);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('NÚMERO DE AUTORIZACIÓN', bx + 4, 36);
  doc.text(invoice.authorization_number || invoice.clave_acceso, bx + 4, 40);
  doc.text(`Fecha autorización: ${invoice.authorized_at ? new Date(invoice.authorized_at).toLocaleString('es-EC') : 'Pendiente'}`, bx + 4, 45);
  doc.text(`Ambiente: ${invoice.ambiente === '2' ? 'PRODUCCIÓN' : 'PRUEBAS'}   Emisión: NORMAL`, bx + 4, 50);
  doc.text('CLAVE DE ACCESO', bx + 4, 55);
  doc.setFont('courier', 'normal');
  doc.setFontSize(7);
  doc.text(invoice.clave_acceso, bx + 4, 59);

  // Comprador
  y = 70;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.roundedRect(left, y - 5, 182, 20, 2, 2);
  doc.text(`Razón social / Nombres: ${invoice.buyer_name}`, left + 3, y);
  doc.text(`${ID_TYPES[invoice.buyer_id_type] || 'Identificación'}: ${invoice.buyer_id}`, left + 120, y);
  y += 5;
  doc.text(`Fecha de emisión: ${invoice.fecha_emision.split('-').reverse().join('/')}`, left + 3, y);
  if (invoice.buyer_email) doc.text(`Email: ${invoice.buyer_email}`, left + 120, y);
  y += 5;
  if (invoice.buyer_address) doc.text(`Dirección: ${invoice.buyer_address}`, left + 3, y);

  // Detalle
  y = 98;
  doc.setFont('helvetica', 'bold');
  doc.setFillColor(240, 240, 240);
  doc.rect(left, y - 5, 182, 7, 'F');
  doc.text('Cód.', left + 2, y);
  doc.text('Descripción', left + 22, y);
  doc.text('Cant.', left + 112, y);
  doc.text('P. unitario', left + 130, y);
  doc.text('Total', left + 165, y);
  doc.setFont('helvetica', 'normal');
  for (const item of invoice.items || []) {
    y += 7;
    doc.text(String(item.codigo).slice(0, 10), left + 2, y);
    doc.text(doc.splitTextToSize(item.descripcion, 86), left + 22, y);
    doc.text(Number(item.cantidad).toFixed(2), left + 112, y);
    doc.text(Number(item.precioUnitario).toFixed(2), left + 130, y);
    doc.text(Number(item.subtotal).toFixed(2), left + 165, y);
  }

  // Totales
  y += 14;
  const rows: [string, number][] = [
    [`Subtotal ${Number(invoice.iva_rate)}%`, Number(invoice.subtotal_iva)],
    ['Subtotal 0%', Number(invoice.subtotal_0)],
    ['Descuento', 0],
    [`IVA ${Number(invoice.iva_rate)}%`, Number(invoice.iva)],
    ['VALOR TOTAL', Number(invoice.total)],
  ];
  rows.forEach(([label, value], i) => {
    if (i === rows.length - 1) doc.setFont('helvetica', 'bold');
    doc.text(label, left + 120, y);
    doc.text(`$${value.toFixed(2)}`, left + 165, y);
    y += 6;
  });
  doc.setFont('helvetica', 'normal');
  doc.text(`Forma de pago: ${FORMAS_PAGO[invoice.forma_pago] || invoice.forma_pago}`, left, y - 24);

  doc.setFontSize(7);
  doc.setTextColor(120);
  doc.text('Documento generado por ReservasEC. Valide este comprobante en srienlinea.sri.gob.ec con la clave de acceso.', left, 285);
  doc.save(`factura-${invoice.numero}.pdf`);
}

export function downloadText(filename: string, content: string, type = 'application/xml') {
  const blob = new Blob([content], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
