import { Router } from 'express';
import { env } from '../env.js';
import { encryptSecret } from '../lib/crypto.js';
import { asyncHandler, HttpError, optionalString, rateLimit, requireUuid } from '../lib/http.js';
import { getAdminClient, isBusinessAdmin, isBusinessStaff, requireUser } from '../lib/supabase.js';
import { frecuenciaDeclaracion } from '../lib/sri/calendario.js';
import { runTaxJob, syncDeclarations } from '../lib/sri/declaraciones.js';
import { runAppointmentReminders } from '../lib/reminders.js';
import { runSubscriptionJob } from './subscriptions.js';
import { readCertificateInfo } from '../lib/sri/firma.js';
import { validarIdentificacion, validarRuc, type TipoIdentificacion } from '../lib/sri/identificacion.js';
import { issueInvoiceForAppointment, loadTaxSettings, sendToSri, type BuyerInput, type TaxSettingsRow } from '../lib/sri/service.js';

export const sriRouter = Router();

const REGIMENES = ['general', 'rimpe_emprendedor', 'rimpe_negocio_popular'];
const IVA_RATES = [0, 5, 8, 12, 13, 14, 15];

function publicTaxSettings(row: TaxSettingsRow | null) {
  return {
    enabled: row?.enabled ?? false,
    ruc: row?.ruc ?? '',
    razon_social: row?.razon_social ?? '',
    nombre_comercial: row?.nombre_comercial ?? '',
    dir_matriz: row?.dir_matriz ?? '',
    dir_establecimiento: row?.dir_establecimiento ?? '',
    estab: row?.estab ?? '001',
    pto_emi: row?.pto_emi ?? '001',
    next_secuencial: row?.next_secuencial ?? 1,
    ambiente: row?.ambiente ?? '1',
    regimen: row?.regimen ?? 'general',
    obligado_contabilidad: row?.obligado_contabilidad ?? false,
    contribuyente_especial: row?.contribuyente_especial ?? '',
    agente_retencion: row?.agente_retencion ?? '',
    iva_rate: Number(row?.iva_rate ?? 15),
    prices_include_tax: row?.prices_include_tax ?? true,
    auto_invoice: row?.auto_invoice ?? false,
    reminder_days: row?.reminder_days ?? 5,
    has_certificate: Boolean(row?.cert_p12_encrypted),
    cert_subject: row?.cert_subject ?? null,
    cert_valid_to: row?.cert_valid_to ?? null,
    declaration_frequency: frecuenciaDeclaracion(row?.regimen ?? 'general'),
    encryption_configured: env.paymentSecretsKey.length >= 32,
  };
}

// ---------------------------------------------------------------------
// Configuración tributaria
// ---------------------------------------------------------------------
sriRouter.get(
  '/sri/businesses/:businessId/settings',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const businessId = requireUuid(req.params.businessId, 'businessId');
    if (!(await isBusinessAdmin(user.id, businessId))) throw new HttpError(403, 'No autorizado');
    res.json({ success: true, settings: publicTaxSettings(await loadTaxSettings(businessId)) });
  }),
);

sriRouter.put(
  '/sri/businesses/:businessId/settings',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const businessId = requireUuid(req.params.businessId, 'businessId');
    if (!(await isBusinessAdmin(user.id, businessId))) throw new HttpError(403, 'No autorizado');

    const b = req.body || {};
    const current = await loadTaxSettings(businessId);
    const ruc = optionalString(b.ruc, 'ruc', 13);
    if (ruc && !validarRuc(ruc)) throw new HttpError(400, 'El RUC no es válido');
    const estab = String(b.estab ?? '001');
    const ptoEmi = String(b.pto_emi ?? '001');
    if (!/^\d{3}$/.test(estab) || !/^\d{3}$/.test(ptoEmi)) throw new HttpError(400, 'Establecimiento y punto de emisión deben tener 3 dígitos');
    if (!['1', '2'].includes(String(b.ambiente))) throw new HttpError(400, 'Ambiente inválido');
    if (!REGIMENES.includes(b.regimen)) throw new HttpError(400, 'Régimen inválido');
    const ivaRate = Number(b.iva_rate);
    if (!IVA_RATES.includes(ivaRate)) throw new HttpError(400, 'Tarifa de IVA inválida');
    const nextSecuencial = Number(b.next_secuencial ?? current?.next_secuencial ?? 1);
    if (!Number.isInteger(nextSecuencial) || nextSecuencial < 1 || nextSecuencial > 999999999) {
      throw new HttpError(400, 'El secuencial debe ser un número entre 1 y 999999999');
    }

    // Firma electrónica (.p12): se valida, se cifra y nunca vuelve al navegador
    let certFields: Partial<TaxSettingsRow> = {};
    if (b.certificate_base64) {
      if (env.paymentSecretsKey.length < 32) throw new HttpError(503, 'Configura PAYMENT_SECRETS_KEY en el servidor para guardar la firma');
      const p12 = String(b.certificate_base64).replace(/^data:[^,]+,/, '');
      const password = String(b.certificate_password || '');
      if (p12.length > 200_000) throw new HttpError(400, 'El archivo de firma es demasiado grande');
      let info;
      try {
        info = readCertificateInfo(p12, password);
      } catch (err: any) {
        throw new HttpError(400, err.message);
      }
      if (info.validTo < new Date()) throw new HttpError(400, 'La firma electrónica está caducada');
      certFields = {
        cert_p12_encrypted: encryptSecret(p12, env.paymentSecretsKey),
        cert_password_encrypted: encryptSecret(password, env.paymentSecretsKey),
        cert_subject: info.subject,
        cert_valid_to: info.validTo.toISOString(),
      };
    }

    const enabled = Boolean(b.enabled);
    const hasCert = Boolean(certFields.cert_p12_encrypted || current?.cert_p12_encrypted);
    if (enabled && (!ruc || !b.razon_social || !b.dir_matriz || !hasCert)) {
      throw new HttpError(400, 'Para activar la facturación necesitas RUC, razón social, dirección matriz y la firma .p12');
    }

    const row = {
      business_id: businessId,
      enabled,
      ruc,
      razon_social: optionalString(b.razon_social, 'razon_social', 300),
      nombre_comercial: optionalString(b.nombre_comercial, 'nombre_comercial', 300),
      dir_matriz: optionalString(b.dir_matriz, 'dir_matriz', 300),
      dir_establecimiento: optionalString(b.dir_establecimiento, 'dir_establecimiento', 300),
      estab,
      pto_emi: ptoEmi,
      next_secuencial: nextSecuencial,
      ambiente: String(b.ambiente),
      regimen: b.regimen,
      obligado_contabilidad: Boolean(b.obligado_contabilidad),
      contribuyente_especial: optionalString(b.contribuyente_especial, 'contribuyente_especial', 13),
      agente_retencion: optionalString(b.agente_retencion, 'agente_retencion', 8),
      iva_rate: ivaRate,
      prices_include_tax: b.prices_include_tax !== false,
      auto_invoice: Boolean(b.auto_invoice),
      reminder_days: Math.min(30, Math.max(0, Number(b.reminder_days ?? 5) || 0)),
      ...certFields,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await getAdminClient().from('business_tax_settings').upsert(row).select().single();
    if (error) throw error;
    res.json({ success: true, settings: publicTaxSettings(data as TaxSettingsRow) });
  }),
);

// ---------------------------------------------------------------------
// Facturas
// ---------------------------------------------------------------------
function parseBuyer(raw: any): BuyerInput | null {
  if (!raw) return null;
  const buyer: BuyerInput = {
    id_type: String(raw.id_type) as TipoIdentificacion,
    id: String(raw.id || '').trim(),
    name: String(raw.name || '').trim(),
    email: optionalString(raw.email, 'email', 160),
    address: optionalString(raw.address, 'address', 300),
  };
  const err = validarIdentificacion(buyer.id_type, buyer.id);
  if (err) throw new HttpError(400, err);
  if (!buyer.name) throw new HttpError(400, 'Falta el nombre o razón social del comprador');
  return buyer;
}

sriRouter.post(
  '/sri/appointments/:appointmentId/invoice',
  rateLimit({ windowMs: 60_000, max: 30, key: 'sri-invoice' }),
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const appointmentId = requireUuid(req.params.appointmentId, 'appointmentId');
    const { data: apt } = await getAdminClient().from('appointments').select('business_id').eq('id', appointmentId).maybeSingle();
    if (!apt) throw new HttpError(404, 'Cita no encontrada');
    if (!(await isBusinessStaff(user.id, apt.business_id))) throw new HttpError(403, 'No autorizado');

    const result = await issueInvoiceForAppointment(appointmentId, {
      buyer: parseBuyer(req.body?.buyer),
      createdBy: user.id,
      auto: req.body?.auto === true,
    });
    res.json({ success: true, invoice: result });
  }),
);

sriRouter.post(
  '/sri/invoices/:invoiceId/refresh',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const invoiceId = requireUuid(req.params.invoiceId, 'invoiceId');
    const { data: invoice } = await getAdminClient().from('electronic_invoices').select('*').eq('id', invoiceId).maybeSingle();
    if (!invoice) throw new HttpError(404, 'Factura no encontrada');
    if (!(await isBusinessStaff(user.id, invoice.business_id))) throw new HttpError(403, 'No autorizado');
    if (!['signed', 'received'].includes(invoice.status)) {
      res.json({ success: true, invoice: { id: invoice.id, status: invoice.status, numero: invoice.numero } });
      return;
    }
    res.json({ success: true, invoice: await sendToSri(invoice) });
  }),
);

// ---------------------------------------------------------------------
// Declaraciones
// ---------------------------------------------------------------------
sriRouter.post(
  '/sri/businesses/:businessId/declarations/sync',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const businessId = requireUuid(req.params.businessId, 'businessId');
    if (!(await isBusinessAdmin(user.id, businessId))) throw new HttpError(403, 'No autorizado');
    res.json({ success: true, declarations: await syncDeclarations(businessId) });
  }),
);

// ---------------------------------------------------------------------
// Tarea programada (Vercel Cron o cualquier cron externo)
// ---------------------------------------------------------------------
const handleCron = asyncHandler(async (req, res) => {
  const secret = process.env.CRON_SECRET || '';
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) throw new HttpError(401, 'No autorizado');
  // Cada tarea es independiente: si una falla, las demás se ejecutan igual
  const report = await runTaxJob().catch((e) => ({ error: String(e?.message || e) }));
  // Misma tarea diaria: planes vencidos y avisos de renovación
  const subscriptions = await runSubscriptionJob().catch((e) => ({ error: String(e?.message || e) }));
  const reminders = await runAppointmentReminders().catch((e) => ({ error: String(e?.message || e) }));
  res.json({ success: true, report, subscriptions, reminders });
});
sriRouter.get('/cron/tax', handleCron);
sriRouter.post('/cron/tax', handleCron);
