/**
 * Orquestación de la facturación electrónica: datos del negocio + cita → XML → firma → SRI.
 */
import { env } from '../../env.js';
import { decryptSecret } from '../crypto.js';
import { sendMail, escapeHtml } from '../email.js';
import { HttpError } from '../http.js';
import { getAdminClient } from '../supabase.js';
import { generarClaveAcceso } from './claveAcceso.js';
import { calcularTotales, construirFacturaXml, type Regimen } from './factura.js';
import { firmarComprobante } from './firma.js';
import {
  CONSUMIDOR_FINAL,
  LIMITE_CONSUMIDOR_FINAL,
  validarIdentificacion,
  type TipoIdentificacion,
} from './identificacion.js';
import { consultarAutorizacion, enviarRecepcion, esClaveYaRegistrada, esSecuencialRegistrado, type SriMensaje } from './webservice.js';

export interface TaxSettingsRow {
  business_id: string;
  enabled: boolean;
  ruc: string | null;
  razon_social: string | null;
  nombre_comercial: string | null;
  dir_matriz: string | null;
  dir_establecimiento: string | null;
  estab: string;
  pto_emi: string;
  next_secuencial: number;
  ambiente: '1' | '2';
  regimen: Regimen;
  obligado_contabilidad: boolean;
  contribuyente_especial: string | null;
  agente_retencion: string | null;
  iva_rate: number;
  prices_include_tax: boolean;
  auto_invoice: boolean;
  reminder_days: number;
  cert_p12_encrypted: string | null;
  cert_password_encrypted: string | null;
  cert_subject: string | null;
  cert_valid_to: string | null;
}

export interface BuyerInput {
  id_type: TipoIdentificacion;
  id: string;
  name: string;
  email?: string | null;
  address?: string | null;
}

export async function loadTaxSettings(businessId: string): Promise<TaxSettingsRow | null> {
  const { data, error } = await getAdminClient().from('business_tax_settings').select('*').eq('business_id', businessId).maybeSingle();
  if (error) throw error;
  return data as TaxSettingsRow | null;
}

/** Fecha actual en Ecuador (YYYY-MM-DD). */
export const todayEcuador = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

function assertReady(settings: TaxSettingsRow | null): asserts settings is TaxSettingsRow & { ruc: string; razon_social: string; dir_matriz: string } {
  if (!settings || !settings.enabled) throw new HttpError(409, 'La facturación electrónica no está activada para este negocio');
  if (!settings.ruc || !settings.razon_social || !settings.dir_matriz) {
    throw new HttpError(409, 'Completa RUC, razón social y dirección matriz en la configuración tributaria');
  }
  if (!settings.cert_p12_encrypted || !settings.cert_password_encrypted) {
    throw new HttpError(409, 'Sube la firma electrónica (.p12) en la configuración tributaria');
  }
  if (settings.regimen === 'rimpe_negocio_popular') {
    throw new HttpError(409, 'Los negocios populares RIMPE emiten notas de venta, no facturas electrónicas');
  }
  if (env.paymentSecretsKey.length < 32) throw new HttpError(503, 'Falta PAYMENT_SECRETS_KEY en el servidor');
}

const formatMessages = (mensajes: SriMensaje[]) =>
  mensajes.map((m) => [m.identificador, m.mensaje, m.informacionAdicional].filter(Boolean).join(' · ')).join(' | ');

/**
 * Emite (o reintenta) la factura electrónica de una cita.
 * @param opts.auto  true = solo emite si el negocio tiene la facturación automática activa
 */
export async function issueInvoiceForAppointment(
  appointmentId: string,
  opts: { buyer?: BuyerInput | null; createdBy?: string | null; auto?: boolean } = {},
) {
  const admin = getAdminClient();
  const { data: apt, error } = await admin
    .from('appointments')
    .select('*, service:services(id, name), client:profiles!appointments_client_id_fkey(id, full_name, email, phone, tax_id_type, tax_id, billing_name, billing_address)')
    .eq('id', appointmentId)
    .maybeSingle();
  if (error) throw error;
  if (!apt) throw new HttpError(404, 'Cita no encontrada');

  const settings = await loadTaxSettings(apt.business_id);
  if (opts.auto && !settings?.auto_invoice) return { skipped: true as const, reason: 'Facturación automática desactivada' };
  assertReady(settings);

  // Establecimiento SRI = sucursal de la cita
  const { data: branch } = await admin
    .from('branches')
    .select('id, name, address, sri_estab, sri_pto_emi')
    .eq('id', apt.branch_id)
    .maybeSingle();
  if (!branch) throw new HttpError(409, 'La cita no tiene una sucursal válida');

  // Límite de facturas del plan (Esencial: 50 al mes)
  const { data: limits } = await admin.rpc('business_limits', { p_business_id: apt.business_id });
  const monthlyLimit = (limits as any)?.invoices_per_month as number | null | undefined;
  if (monthlyLimit) {
    const monthStart = `${todayEcuador().slice(0, 7)}-01`;
    const { count } = await admin
      .from('electronic_invoices')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', apt.business_id)
      .gte('fecha_emision', monthStart)
      .in('status', ['signed', 'received', 'authorized']);
    if ((count ?? 0) >= monthlyLimit) {
      throw new HttpError(409, `Tu plan incluye ${monthlyLimit} facturas al mes y ya alcanzaste el límite. Cambia al plan Profesional para facturación ilimitada.`);
    }
  }

  if (!['attended', 'reserved'].includes(apt.status)) {
    throw new HttpError(409, 'Solo se facturan citas confirmadas o atendidas');
  }

  const { data: existing } = await admin
    .from('electronic_invoices')
    .select('id, status, numero')
    .eq('appointment_id', apt.id)
    .in('status', ['pending', 'signed', 'received', 'authorized'])
    .maybeSingle();
  if (existing) {
    if (opts.auto) return { skipped: true as const, reason: `Ya existe la factura ${existing.numero}` };
    throw new HttpError(409, `La cita ya tiene la factura ${existing.numero} (${existing.status})`);
  }

  // Comprador: datos enviados > datos de facturación del cliente > consumidor final
  const client = apt.client || {};
  const buyer: BuyerInput = opts.buyer ?? (client.tax_id && client.tax_id_type
    ? {
        id_type: client.tax_id_type,
        id: client.tax_id,
        name: client.billing_name || client.full_name,
        email: client.email,
        address: client.billing_address,
      }
    : { id_type: '07', id: CONSUMIDOR_FINAL.id, name: CONSUMIDOR_FINAL.nombre, email: client.email });
  const idError = validarIdentificacion(buyer.id_type, buyer.id);
  if (idError) throw new HttpError(400, `Comprador: ${idError}`);
  if (!buyer.name?.trim()) throw new HttpError(400, 'Falta el nombre o razón social del comprador');

  const price = Number(apt.price_at_booking ?? 0);
  if (price <= 0) throw new HttpError(409, 'La cita no tiene un valor a facturar');
  const totales = calcularTotales(
    [{ codigo: String(apt.service?.id || 'SERV').slice(0, 8).toUpperCase(), descripcion: apt.service?.name || 'Servicio', cantidad: 1, precio: price }],
    Number(settings.iva_rate),
    settings.prices_include_tax,
  );
  if (buyer.id_type === '07' && totales.total > LIMITE_CONSUMIDOR_FINAL) {
    throw new HttpError(400, `Para montos mayores a $${LIMITE_CONSUMIDOR_FINAL} el SRI exige identificar al comprador (cédula o RUC)`);
  }

  // Pago en línea aprobado → tarjeta (19); si no, sin utilización del sistema financiero (01)
  const { data: payment } = await admin
    .from('payments')
    .select('id')
    .eq('appointment_id', apt.id)
    .eq('status', 'approved')
    .limit(1)
    .maybeSingle();
  const formaPago = payment ? '19' : '01';

  const { data: secuencial, error: seqError } = await admin.rpc('allocate_invoice_secuencial', { p_branch_id: branch.id });
  if (seqError) throw seqError;

  const fechaEmision = todayEcuador();
  const claveAcceso = generarClaveAcceso({
    fechaEmision,
    tipoComprobante: '01',
    ruc: settings.ruc,
    ambiente: settings.ambiente,
    estab: branch.sri_estab,
    ptoEmi: branch.sri_pto_emi,
    secuencial: Number(secuencial),
  });
  const numero = `${branch.sri_estab}-${branch.sri_pto_emi}-${String(secuencial).padStart(9, '0')}`;

  const xml = construirFacturaXml({
    emisor: {
      ruc: settings.ruc,
      razonSocial: settings.razon_social,
      nombreComercial: settings.nombre_comercial,
      dirMatriz: settings.dir_matriz,
      dirEstablecimiento: branch.address || settings.dir_establecimiento,
      estab: branch.sri_estab,
      ptoEmi: branch.sri_pto_emi,
      ambiente: settings.ambiente,
      obligadoContabilidad: settings.obligado_contabilidad,
      contribuyenteEspecial: settings.contribuyente_especial,
      agenteRetencion: settings.agente_retencion,
      regimen: settings.regimen,
    },
    comprador: {
      tipo: buyer.id_type,
      identificacion: buyer.id,
      razonSocial: buyer.name,
      direccion: buyer.address,
      email: buyer.email,
    },
    claveAcceso,
    secuencial: Number(secuencial),
    fechaEmision,
    ivaRate: Number(settings.iva_rate),
    totales,
    formaPago,
    infoAdicional: {
      Email: buyer.email || undefined,
      Telefono: client.phone || undefined,
      Cita: `${apt.appointment_date} ${String(apt.start_time).slice(0, 5)}`,
    },
  });

  const p12 = decryptSecret(settings.cert_p12_encrypted!, env.paymentSecretsKey);
  const password = decryptSecret(settings.cert_password_encrypted!, env.paymentSecretsKey);
  const xmlSigned = firmarComprobante(xml, p12, password);

  const { data: invoice, error: insertError } = await admin
    .from('electronic_invoices')
    .insert({
      business_id: apt.business_id,
      appointment_id: apt.id,
      payment_id: payment?.id ?? null,
      ambiente: settings.ambiente,
      branch_id: branch.id,
      estab: branch.sri_estab,
      pto_emi: branch.sri_pto_emi,
      secuencial: Number(secuencial),
      numero,
      clave_acceso: claveAcceso,
      fecha_emision: fechaEmision,
      buyer_id_type: buyer.id_type,
      buyer_id: buyer.id,
      buyer_name: buyer.name,
      buyer_email: buyer.email || null,
      buyer_address: buyer.address || null,
      iva_rate: settings.iva_rate,
      subtotal_iva: totales.subtotalIva,
      subtotal_0: totales.subtotal0,
      iva: totales.iva,
      total: totales.total,
      forma_pago: formaPago,
      items: totales.items,
      status: 'signed',
      xml_signed: xmlSigned,
      created_by: opts.createdBy ?? null,
    })
    .select()
    .single();
  if (insertError) throw insertError;

  return sendToSri(invoice);
}

/** Envía (o reenvía) una factura firmada al SRI y consulta su autorización. */
export async function sendToSri(invoice: any) {
  const admin = getAdminClient();
  let current = invoice;

  const update = async (patch: Record<string, unknown>) => {
    const { data, error } = await admin.from('electronic_invoices').update(patch).eq('id', current.id).select().single();
    if (error) throw error;
    current = data;
  };

  try {
    if (current.status === 'signed' || current.status === 'error') {
      const recepcion = await enviarRecepcion(current.xml_signed, current.ambiente);
      if (recepcion.estado === 'RECIBIDA' || esClaveYaRegistrada(recepcion)) {
        await update({ status: 'received', sri_messages: recepcion.mensajes });
      } else {
        await update({ status: 'rejected', sri_messages: recepcion.mensajes });
        const hint = esSecuencialRegistrado(recepcion)
          ? ' El número ya se usó antes con este RUC: sube el "siguiente secuencial" de la sucursal y vuelve a emitir.'
          : '';
        return summarize(current, `El SRI devolvió el comprobante: ${formatMessages(recepcion.mensajes)}.${hint}`);
      }
    }

    if (current.status === 'received') {
      // El SRI suele autorizar en segundos; se consulta hasta 3 veces
      for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 2000));
        const auth = await consultarAutorizacion(current.clave_acceso, current.ambiente);
        if (auth.estado === 'AUTORIZADO') {
          await update({
            status: 'authorized',
            authorization_number: auth.numeroAutorizacion || current.clave_acceso,
            authorized_at: auth.fechaAutorizacion ? new Date(auth.fechaAutorizacion).toISOString() : new Date().toISOString(),
            xml_authorized: auth.xmlAutorizado,
            sri_messages: auth.mensajes,
          });
          sendInvoiceEmail(current).catch((e) => console.warn('[sri] correo de factura no enviado:', e));
          break;
        }
        if (auth.estado === 'NO AUTORIZADO') {
          await update({ status: 'rejected', sri_messages: auth.mensajes });
          return summarize(current, `No autorizada: ${formatMessages(auth.mensajes)}`);
        }
      }
    }
  } catch (err: any) {
    // Error de red con el SRI: queda firmada/recibida para reintentar
    await update({ sri_messages: [{ tipo: 'ERROR', mensaje: err.message || String(err) }] });
    return summarize(current, `No se pudo comunicar con el SRI: ${err.message}. Se reintentará automáticamente.`);
  }

  return summarize(current);
}

function summarize(invoice: any, message?: string) {
  return {
    id: invoice.id,
    numero: invoice.numero,
    clave_acceso: invoice.clave_acceso,
    status: invoice.status,
    total: Number(invoice.total),
    authorization_number: invoice.authorization_number,
    message:
      message ||
      (invoice.status === 'authorized'
        ? 'Factura autorizada por el SRI'
        : invoice.status === 'received'
          ? 'Recibida por el SRI, en proceso de autorización'
          : undefined),
  };
}

async function sendInvoiceEmail(invoice: any) {
  if (!invoice.buyer_email) return;
  const { data: biz } = await getAdminClient().from('businesses').select('name').eq('id', invoice.business_id).maybeSingle();
  await sendMail(
    [invoice.buyer_email],
    `Factura electrónica ${invoice.numero} · ${biz?.name || 'ReservasEC'}`,
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333">
      <p>Hola <strong>${escapeHtml(invoice.buyer_name)}</strong>,</p>
      <p>Adjuntamos tu factura electrónica <strong>${escapeHtml(invoice.numero)}</strong> de <strong>${escapeHtml(biz?.name || '')}</strong> por <strong>$${Number(invoice.total).toFixed(2)}</strong>.</p>
      <p>Clave de acceso / autorización:<br><code>${escapeHtml(invoice.authorization_number || invoice.clave_acceso)}</code></p>
      <p style="font-size:12px;color:#777">Puedes validarla en el portal del SRI: srienlinea.sri.gob.ec</p>
    </div>`,
    [{ filename: `factura-${invoice.numero}.xml`, content: invoice.xml_authorized || invoice.xml_signed, contentType: 'application/xml' }],
  );
}
