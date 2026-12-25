import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { env } from '../env.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { asyncHandler, HttpError, optionalString, rateLimit, requireString, requireUuid } from '../lib/http.js';
import {
  computePayphoneAmounts,
  createPayphoneClient,
  generateClientTransactionId,
  isApproved,
  PayphoneError,
  normalizeCardBrand,
} from '../lib/payphone.js';
import { paymentReviewEmail, sendMail } from '../lib/email.js';
import { netBalance } from '../lib/money.js';
import { getAdminClient, getBusinessAdminEmails, getRequestUser, isBusinessAdmin, requireUser } from '../lib/supabase.js';
import { notifyAppointment } from './notifications.js';

export const paymentsRouter = Router();

type Environment = 'mock' | 'test' | 'live';

interface PaymentSettingsRow {
  business_id: string;
  enabled: boolean;
  environment: Environment;
  store_id: string | null;
  token_encrypted: string | null;
  tax_rate: number;
  prices_include_tax: boolean;
  payment_window_minutes: number;
}

async function loadSettings(businessId: string): Promise<PaymentSettingsRow | null> {
  const { data, error } = await getAdminClient()
    .from('business_payment_settings')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle();
  if (error) throw error;
  return data as PaymentSettingsRow | null;
}

function publicSettings(row: PaymentSettingsRow | null) {
  return {
    enabled: row?.enabled ?? false,
    environment: (row?.environment ?? 'mock') as Environment,
    store_id: row?.store_id ?? '',
    has_token: Boolean(row?.token_encrypted),
    tax_rate: Number(row?.tax_rate ?? 15),
    prices_include_tax: row?.prices_include_tax ?? true,
    payment_window_minutes: row?.payment_window_minutes ?? 15,
    mock_allowed: env.allowMockPayments,
    encryption_configured: env.paymentSecretsKey.length >= 32,
    response_url: `${env.appUrl}/pago/respuesta`,
  };
}

function payphoneFor(settings: PaymentSettingsRow) {
  if (!settings.token_encrypted) throw new HttpError(409, 'El negocio no tiene configurado el token de PayPhone');
  if (env.paymentSecretsKey.length < 32) throw new HttpError(503, 'Falta PAYMENT_SECRETS_KEY en el servidor');
  const token = decryptSecret(settings.token_encrypted, env.paymentSecretsKey);
  return createPayphoneClient(env.payphoneBaseUrl, token);
}

async function loadPaymentByTx(clientTransactionId: string) {
  const { data, error } = await getAdminClient()
    .from('payments')
    .select('*')
    .eq('client_transaction_id', clientTransactionId)
    .maybeSingle();
  if (error) throw error;
  return data as any;
}

async function applyResult(params: {
  clientTransactionId: string;
  approved: boolean;
  providerTransactionId?: number | null;
  authorizationCode?: string | null;
  cardBrand?: string | null;
  lastDigits?: string | null;
  response?: unknown;
}) {
  const { data, error } = await getAdminClient().rpc('apply_payment_result', {
    p_client_transaction_id: params.clientTransactionId,
    p_approved: params.approved,
    p_provider_transaction_id: params.providerTransactionId ?? null,
    p_authorization_code: params.authorizationCode ?? null,
    p_card_brand: params.cardBrand ?? null,
    p_last_digits: params.lastDigits ?? null,
    p_response: (params.response as object) ?? null,
  });
  if (error) throw error;
  const payment = data as any;
  if (payment?.status === 'approved' && payment.appointment_id) {
    notifyAppointment(payment.appointment_id, 'paid').catch((e) => console.warn('[pagos] correo no enviado:', e));
  }
  return payment;
}

async function paymentSummary(payment: any) {
  let appointment = null;
  if (payment?.appointment_id) {
    const { data } = await getAdminClient()
      .from('appointments')
      .select('id, appointment_date, start_time, status, payment_status, amount_due, price_at_booking, service:services(name), business:businesses(name, slug)')
      .eq('id', payment.appointment_id)
      .maybeSingle();
    appointment = data;
  }
  return {
    status: payment.status,
    amount: payment.amount_cents / 100,
    kind: payment.kind,
    environment: payment.environment,
    authorization_code: payment.authorization_code,
    card_brand: payment.card_brand,
    last_digits: payment.last_digits,
    notes: payment.notes,
    appointment,
  };
}

// ---------------------------------------------------------------------
// Configuración de PayPhone por negocio (solo administradores)
// ---------------------------------------------------------------------
paymentsRouter.get(
  '/businesses/:businessId/payment-settings',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const businessId = requireUuid(req.params.businessId, 'businessId');
    if (!(await isBusinessAdmin(user.id, businessId))) throw new HttpError(403, 'No autorizado');
    res.json({ success: true, settings: publicSettings(await loadSettings(businessId)) });
  }),
);

paymentsRouter.put(
  '/businesses/:businessId/payment-settings',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const businessId = requireUuid(req.params.businessId, 'businessId');
    if (!(await isBusinessAdmin(user.id, businessId))) throw new HttpError(403, 'No autorizado');

    const body = req.body || {};
    const current = await loadSettings(businessId);
    const environment = body.environment as Environment;
    if (!['mock', 'test', 'live'].includes(environment)) throw new HttpError(400, 'Ambiente inválido');
    if (environment === 'mock' && !env.allowMockPayments && body.enabled) {
      throw new HttpError(400, 'El modo simulación está deshabilitado en este servidor');
    }
    const taxRate = Number(body.tax_rate);
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) throw new HttpError(400, 'Tarifa de IVA inválida');
    const window = Number(body.payment_window_minutes ?? 15);
    if (!Number.isInteger(window) || window < 5 || window > 60) throw new HttpError(400, 'La ventana de pago debe estar entre 5 y 60 minutos');

    let tokenEncrypted = current?.token_encrypted ?? null;
    const newToken = optionalString(body.token, 'token', 4000);
    if (newToken) {
      if (env.paymentSecretsKey.length < 32) {
        throw new HttpError(503, 'Configura PAYMENT_SECRETS_KEY (mínimo 32 caracteres) en el servidor para guardar tokens');
      }
      tokenEncrypted = encryptSecret(newToken, env.paymentSecretsKey);
    }
    if (body.clear_token === true) tokenEncrypted = null;

    const enabled = Boolean(body.enabled);
    if (enabled && environment !== 'mock' && !tokenEncrypted) {
      throw new HttpError(400, 'Para activar cobros reales necesitas el token de PayPhone');
    }

    const row = {
      business_id: businessId,
      enabled,
      environment,
      store_id: optionalString(body.store_id, 'store_id', 200),
      token_encrypted: tokenEncrypted,
      tax_rate: taxRate,
      prices_include_tax: body.prices_include_tax !== false,
      payment_window_minutes: window,
      updated_at: new Date().toISOString(),
    };
    const { error } = await getAdminClient().from('business_payment_settings').upsert(row);
    if (error) throw error;
    res.json({ success: true, settings: publicSettings(row as PaymentSettingsRow) });
  }),
);

// ---------------------------------------------------------------------
// Iniciar pago de una cita
// ---------------------------------------------------------------------
paymentsRouter.post(
  '/payments/prepare',
  rateLimit({ windowMs: 60_000, max: 20, key: 'prepare' }),
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const appointmentId = requireUuid(req.body?.appointmentId, 'appointmentId');
    const admin = getAdminClient();

    const { data: apt, error } = await admin
      .from('appointments')
      .select('*, service:services(name), business:businesses(name)')
      .eq('id', appointmentId)
      .maybeSingle();
    if (error) throw error;
    if (!apt || apt.client_id !== user.id) throw new HttpError(404, 'Cita no encontrada');
    // Dos casos: pago inicial (total o abono) o saldo de una cita con abono ya pagado.
    const isBalance = apt.payment_status === 'deposit_paid' && ['reserved', 'pending'].includes(apt.status);
    if (!isBalance && (apt.status !== 'awaiting_payment' || apt.payment_status !== 'pending')) {
      throw new HttpError(409, 'Esta cita no tiene pagos pendientes');
    }
    if (!isBalance && apt.payment_expires_at && new Date(apt.payment_expires_at).getTime() < Date.now()) {
      throw new HttpError(410, 'El tiempo para pagar esta reserva venció. Vuelve a reservar el horario.');
    }
    const dueAmount = isBalance
      ? netBalance(apt)
      : Number(apt.amount_due);
    if (!(dueAmount > 0)) throw new HttpError(409, 'Esta cita no tiene saldo pendiente');

    const settings = await loadSettings(apt.business_id);
    if (!settings?.enabled) throw new HttpError(409, 'Este negocio no tiene pagos en línea activos');

    const totalCents = Math.round(dueAmount * 100);
    // Se cobra el IVA que se mostró al reservar, aunque el negocio cambie su configuración después
    const addedTax = Number(apt.tax_rate_added || 0);
    const amounts = computePayphoneAmounts(totalCents, addedTax > 0 ? addedTax : Number(settings.tax_rate), addedTax <= 0);
    const kind = isBalance ? 'balance' : Number(apt.amount_due) >= Number(apt.price_at_booking) ? 'full' : 'deposit';
    const clientTransactionId = generateClientTransactionId();

    const { data: payment, error: insertError } = await admin
      .from('payments')
      .insert({
        business_id: apt.business_id,
        appointment_id: apt.id,
        client_id: user.id,
        environment: settings.environment,
        kind,
        client_transaction_id: clientTransactionId,
        amount_cents: amounts.amount,
        amount_with_tax_cents: amounts.amountWithTax,
        amount_without_tax_cents: amounts.amountWithoutTax,
        tax_cents: amounts.tax,
      })
      .select()
      .single();
    if (insertError) throw insertError;

    // El enlace de PayPhone dura 10 minutos: aseguramos que la reserva no venza antes.
    const minExpiry = new Date(Date.now() + 12 * 60_000);
    if (!isBalance && (!apt.payment_expires_at || new Date(apt.payment_expires_at) < minExpiry)) {
      await admin.from('appointments').update({ payment_expires_at: minExpiry.toISOString() }).eq('id', apt.id);
    }

    if (settings.environment === 'mock') {
      if (!env.allowMockPayments) throw new HttpError(409, 'El modo simulación está deshabilitado en este servidor');
      res.json({
        success: true,
        mode: 'mock',
        clientTransactionId,
        redirectUrl: `/pago/simulado?tx=${encodeURIComponent(clientTransactionId)}`,
      });
      return;
    }

    try {
      const payphone = payphoneFor(settings);
      const result = await payphone.prepare({
        ...amounts,
        clientTransactionId,
        storeId: settings.store_id,
        reference: `${isBalance ? 'Saldo ' : ''}${apt.service?.name || 'Cita'} - ${apt.business?.name || 'ReservasEC'}`,
        email: user.email,
        responseUrl: `${env.appUrl}/pago/respuesta`,
        cancellationUrl: `${env.appUrl}/pago/respuesta?cancelado=1&clientTransactionId=${encodeURIComponent(clientTransactionId)}`,
      });
      await admin.from('payments').update({ provider_payment_id: result.paymentId }).eq('id', payment.id);
      res.json({
        success: true,
        mode: settings.environment,
        clientTransactionId,
        redirectUrl: result.payWithCard,
        payWithPayPhone: result.payWithPayPhone,
      });
    } catch (err) {
      await admin.from('payments').update({ status: 'failed', provider_response: { error: String(err) } }).eq('id', payment.id);
      if (err instanceof PayphoneError) {
        console.error('[payphone] Prepare falló:', err.status, err.details);
        throw new HttpError(502, `PayPhone no pudo iniciar el pago: ${err.message}`);
      }
      throw err;
    }
  }),
);

// ---------------------------------------------------------------------
// Confirmación tras la redirección de PayPhone (debe ocurrir en < 5 min)
// ---------------------------------------------------------------------
paymentsRouter.post(
  '/payments/confirm',
  rateLimit({ windowMs: 60_000, max: 30, key: 'confirm' }),
  asyncHandler(async (req, res) => {
    const clientTransactionId = requireString(req.body?.clientTransactionId, 'clientTransactionId', { max: 50 });
    const payment = await loadPaymentByTx(clientTransactionId);
    if (!payment) throw new HttpError(404, 'Pago no encontrado');

    if (['approved', 'refunded', 'canceled'].includes(payment.status)) {
      res.json({ success: true, payment: await paymentSummary(payment) });
      return;
    }

    // Cancelación desde el formulario de PayPhone (sin id de transacción)
    const rawId = req.body?.id;
    if (rawId === undefined || rawId === null || rawId === '' || req.body?.cancelled) {
      const user = await getRequestUser(req);
      if (!user || user.id !== payment.client_id) throw new HttpError(403, 'No autorizado');
      // Se guarda la query con la que volvió PayPhone para poder diagnosticar rechazos automáticos
      const returnQuery = typeof req.body?.returnQuery === 'string' ? req.body.returnQuery.slice(0, 500) : null;
      console.warn('[payphone] Retorno sin id de transacción:', clientTransactionId, returnQuery);
      const updated = await applyResult({
        clientTransactionId,
        approved: false,
        response: { cancelledByUser: Boolean(req.body?.cancelled), returnQuery },
      });
      res.json({ success: true, payment: await paymentSummary(updated) });
      return;
    }

    const transactionId = Number(rawId);
    if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new HttpError(400, 'Identificador de transacción inválido');
    if (payment.environment === 'mock') throw new HttpError(400, 'Los pagos simulados no se confirman con PayPhone');

    const settings = await loadSettings(payment.business_id);
    if (!settings) throw new HttpError(409, 'Configuración de pagos no encontrada');

    let result;
    try {
      result = await payphoneFor(settings).confirm(transactionId, clientTransactionId);
    } catch (err) {
      if (err instanceof PayphoneError) {
        console.error('[payphone] Confirm falló:', err.status, err.details);
        throw new HttpError(502, `No se pudo confirmar el pago con PayPhone: ${err.message}`);
      }
      throw err;
    }

    // Verificaciones defensivas: misma transacción y mismo monto
    const sameTx = String(result.clientTransactionId) === clientTransactionId;
    const sameAmount = Number(result.amount) === Number(payment.amount_cents);
    const approved = isApproved(result) && sameTx && sameAmount;
    if (isApproved(result) && !approved) {
      // Hubo un cobro que no cuadra: no se confirma la cita, pero tampoco se da el pago por cancelado
      console.error('[payphone] Respuesta aprobada pero inconsistente', { sameTx, sameAmount, clientTransactionId });
      if (sameTx && !payment.notes) {
        await getAdminClient()
          .from('payments')
          .update({ notes: 'PayPhone aprobó un monto distinto al esperado. Revísalo en PayPhone Business.', provider_response: result })
          .eq('id', payment.id);
        const mail = paymentReviewEmail({
          reference: clientTransactionId,
          expected: payment.amount_cents / 100,
          received: Number(result.amount) / 100,
        });
        await sendMail(await getBusinessAdminEmails(payment.business_id), mail.subject, mail.html).catch((e) =>
          console.warn('[pagos] aviso no enviado:', e),
        );
      }
      throw new HttpError(409, 'Tu pago necesita revisión del negocio. No vuelvas a pagar: contáctalo con la referencia ' + clientTransactionId + '.');
    }

    const updated = await applyResult({
      clientTransactionId,
      approved,
      providerTransactionId: Number(result.transactionId) || transactionId,
      authorizationCode: (result.authorizationCode as string) || null,
      cardBrand: normalizeCardBrand(result.cardBrand as string, result.cardType as string),
      lastDigits: (result.lastDigits as string) || null,
      response: result,
    });
    res.json({ success: true, payment: await paymentSummary(updated) });
  }),
);

// ---------------------------------------------------------------------
// Simulación local (sin cobro real) — solo si ALLOW_MOCK_PAYMENTS
// ---------------------------------------------------------------------
paymentsRouter.get(
  '/payments/mock/:clientTransactionId',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const payment = await loadPaymentByTx(String(req.params.clientTransactionId));
    if (!payment || payment.client_id !== user.id) throw new HttpError(404, 'Pago no encontrado');
    res.json({ success: true, payment: await paymentSummary(payment) });
  }),
);

paymentsRouter.post(
  '/payments/mock/complete',
  asyncHandler(async (req, res) => {
    if (!env.allowMockPayments) throw new HttpError(403, 'El modo simulación está deshabilitado');
    const user = await requireUser(req);
    const clientTransactionId = requireString(req.body?.clientTransactionId, 'clientTransactionId', { max: 50 });
    const payment = await loadPaymentByTx(clientTransactionId);
    if (!payment || payment.client_id !== user.id) throw new HttpError(404, 'Pago no encontrado');
    if (payment.environment !== 'mock') throw new HttpError(400, 'Este pago no es simulado');

    const approved = req.body?.approved === true;
    const updated = await applyResult({
      clientTransactionId,
      approved,
      providerTransactionId: approved ? randomInt(100000, 999999999) : null,
      authorizationCode: approved ? `SIM${randomInt(1000, 9999)}` : null,
      cardBrand: approved ? 'Simulación' : null,
      lastDigits: approved ? '0000' : null,
      response: { simulated: true, approved },
    });
    res.json({ success: true, payment: await paymentSummary(updated) });
  }),
);

// ---------------------------------------------------------------------
// Reembolso (administrador del negocio)
// ---------------------------------------------------------------------
paymentsRouter.post(
  '/payments/:paymentId/refund',
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    const paymentId = requireUuid(req.params.paymentId, 'paymentId');
    const admin = getAdminClient();
    const { data: payment, error } = await admin.from('payments').select('*').eq('id', paymentId).maybeSingle();
    if (error) throw error;
    if (!payment) throw new HttpError(404, 'Pago no encontrado');
    if (!(await isBusinessAdmin(user.id, payment.business_id))) throw new HttpError(403, 'No autorizado');
    if (payment.status !== 'approved') throw new HttpError(409, 'Solo se pueden reembolsar pagos aprobados');
    if (payment.kind === 'deposit' && payment.appointment_id) {
      const { data: balance } = await admin
        .from('payments')
        .select('id')
        .eq('appointment_id', payment.appointment_id)
        .eq('kind', 'balance')
        .eq('status', 'approved')
        .limit(1);
      if (balance?.length) throw new HttpError(409, 'Reembolsa primero el pago del saldo y después el abono.');
    }

    if (payment.environment !== 'mock') {
      const settings = await loadSettings(payment.business_id);
      if (!settings) throw new HttpError(409, 'Configuración de pagos no encontrada');
      try {
        const ok = await payphoneFor(settings).reverseByClientTransactionId(payment.client_transaction_id);
        if (ok !== true) throw new HttpError(502, 'PayPhone no confirmó el reverso');
      } catch (err) {
        if (err instanceof PayphoneError) {
          throw new HttpError(
            502,
            `PayPhone rechazó el reverso: ${err.message}. Recuerda que solo se permite el mismo día de la transacción; después, anúlalo desde PayPhone Business.`,
          );
        }
        throw err;
      }
    }

    const { data: refunded, error: rpcError } = await admin.rpc('mark_payment_refunded', {
      p_client_transaction_id: payment.client_transaction_id,
    });
    if (rpcError) throw rpcError;
    if (payment.appointment_id) {
      notifyAppointment(payment.appointment_id, 'status').catch(() => undefined);
    }
    res.json({ success: true, payment: await paymentSummary(refunded) });
  }),
);
