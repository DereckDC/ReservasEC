import { randomInt } from 'node:crypto';
import { Router } from 'express';
import { env } from '../env.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { asyncHandler, HttpError, optionalString, rateLimit, requireString, requireUuid } from '../lib/http.js';
import { sendMail, subscriptionReceiptEmail, subscriptionReminderEmail, trialEndingEmail } from '../lib/email.js';
import {
  computePayphoneAmounts,
  createPayphoneClient,
  generateClientTransactionId,
  isApproved,
  normalizeCardBrand,
  PayphoneError,
} from '../lib/payphone.js';
import { getAdminClient, getBusinessAdminEmails, isBusinessAdmin, isSuperadmin, requireUser } from '../lib/supabase.js';
import { PLAN_NAMES, planQuote, type BillingCycle, type PlanId } from '../../src/content/landing.js';

/**
 * Pago de planes de ReservasEC desde el panel del negocio.
 * Se cobra con la cuenta PayPhone de la plataforma (PLATFORM_PAYPHONE_*), nunca con la del negocio.
 */
export const subscriptionsRouter = Router();

type Mode = 'mock' | 'test' | 'live';
const CYCLE_LABELS: Record<BillingCycle, string> = { monthly: 'mensual', annual: 'anual' };

interface PlatformPayphone {
  token: string;
  storeId: string;
  environment: 'test' | 'live';
}

let cachedPlatform: { at: number; value: PlatformPayphone | null } | null = null;

/**
 * Credenciales PayPhone de ReservasEC: primero las que el superadministrador guarda en la
 * plataforma (cifradas en platform_payment_settings) y, si no hay, las variables PLATFORM_PAYPHONE_*.
 */
async function loadPlatformPayphone(): Promise<PlatformPayphone | null> {
  if (cachedPlatform && Date.now() - cachedPlatform.at < 30_000) return cachedPlatform.value;
  let value: PlatformPayphone | null = null;
  const { data: row } = await getAdminClient().from('platform_payment_settings').select('*').eq('id', 1).maybeSingle();
  if (row?.enabled && row.token_encrypted && env.paymentSecretsKey.length >= 32) {
    value = {
      token: decryptSecret(row.token_encrypted, env.paymentSecretsKey),
      storeId: row.store_id || '',
      environment: row.environment === 'live' ? 'live' : 'test',
    };
  } else if (!row?.token_encrypted && env.platformPayphone.token) {
    value = { ...env.platformPayphone };
  }
  cachedPlatform = { at: Date.now(), value };
  return value;
}

export function clearPlatformPayphoneCache() {
  cachedPlatform = null;
}

/** Cómo se cobra en este servidor; null = pago en línea no disponible. */
async function paymentMode(): Promise<Mode | null> {
  const platform = await loadPlatformPayphone();
  if (platform) return platform.environment;
  if (env.allowMockPayments) return 'mock';
  return null;
}

async function platformPayphone() {
  const platform = await loadPlatformPayphone();
  if (!platform) throw new HttpError(503, 'El pago de planes en línea no está configurado');
  return { client: createPayphoneClient(env.payphoneBaseUrl, platform.token), storeId: platform.storeId };
}

async function requireAdmin(req: any, businessId: string) {
  const user = await requireUser(req);
  if (!(await isBusinessAdmin(user.id, businessId))) throw new HttpError(403, 'Solo el administrador del negocio puede gestionar el plan');
  return user;
}

function parseQuote(body: any) {
  const plan = String(body?.plan) as PlanId;
  const cycle = String(body?.cycle) as BillingCycle;
  if (!['esencial', 'profesional', 'premium'].includes(plan)) throw new HttpError(400, 'Plan inválido');
  if (!['monthly', 'annual'].includes(cycle)) throw new HttpError(400, 'Periodo inválido');
  const extra = Number(body?.extra_professionals ?? 0);
  if (!Number.isInteger(extra) || extra < 0 || extra > 50) throw new HttpError(400, 'Cantidad de profesionales adicionales inválida');
  const quote = planQuote(plan, cycle, extra);
  const subtotalCents = Math.round(quote.subtotal * 100);
  const amounts = computePayphoneAmounts(subtotalCents, env.planTaxRate, false);
  return { plan, cycle, quote, amounts };
}

/** No se puede pasar a un plan más pequeño que lo que el negocio ya usa. */
async function assertFitsPlan(businessId: string, plan: PlanId, extra: number) {
  const admin = getAdminClient();
  const { data: limits } = await admin.rpc('plan_limits', { p_plan: plan });
  const l = (limits || {}) as { branches?: number | null; professionals?: number | null };
  const [{ count: branches }, { count: professionals }] = await Promise.all([
    admin.from('branches').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('is_active', true),
    admin.from('professionals').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('is_active', true),
  ]);
  if (l.branches != null && (branches ?? 0) > l.branches) {
    throw new HttpError(409, `Tienes ${branches} sucursales activas y el plan ${PLAN_NAMES[plan]} permite ${l.branches}. Desactiva sucursales o elige otro plan.`);
  }
  if (l.professionals != null && (professionals ?? 0) > l.professionals + extra) {
    const needed = (professionals ?? 0) - l.professionals;
    throw new HttpError(
      409,
      `Tienes ${professionals} profesionales activos y el plan ${PLAN_NAMES[plan]} incluye ${l.professionals}. Agrega ${needed} profesional(es) adicional(es) o elige otro plan.`,
    );
  }
}

function summary(p: any) {
  return {
    id: p.id,
    status: p.status,
    plan: p.plan,
    plan_name: PLAN_NAMES[p.plan] || p.plan,
    cycle: p.cycle,
    extra_professionals: p.extra_professionals,
    environment: p.environment,
    amount: p.amount_cents / 100,
    tax: p.tax_cents / 100,
    authorization_code: p.authorization_code,
    card_brand: p.card_brand,
    last_digits: p.last_digits,
    period_start: p.period_start,
    period_end: p.period_end,
    created_at: p.created_at,
  };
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
  const { data, error } = await getAdminClient().rpc('apply_subscription_payment', {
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
  if (payment?.status === 'approved' && params.approved) {
    sendReceipt(payment).catch((e) => console.warn('[planes] comprobante no enviado:', e));
  }
  return payment;
}

async function sendReceipt(payment: any) {
  const { data: biz } = await getAdminClient().from('businesses').select('name').eq('id', payment.business_id).maybeSingle();
  const emails = await getBusinessAdminEmails(payment.business_id);
  const mail = subscriptionReceiptEmail({
    businessName: biz?.name || 'Tu negocio',
    planName: PLAN_NAMES[payment.plan] || payment.plan,
    cycleLabel: CYCLE_LABELS[payment.cycle as BillingCycle],
    extraProfessionals: payment.extra_professionals,
    amount: payment.amount_cents / 100,
    periodEnd: payment.period_end,
    authorizationCode: payment.authorization_code,
    card: payment.card_brand ? `${payment.card_brand}${payment.last_digits ? ` •••• ${payment.last_digits}` : ''}` : null,
  });
  await sendMail(emails, mail.subject, mail.html);
}

async function loadByTx(clientTransactionId: string) {
  const { data, error } = await getAdminClient()
    .from('subscription_payments')
    .select('*')
    .eq('client_transaction_id', clientTransactionId)
    .maybeSingle();
  if (error) throw error;
  return data as any;
}

// ---------------------------------------------------------------------
// Estado del plan, precios e historial
// ---------------------------------------------------------------------
subscriptionsRouter.get(
  '/subscriptions/:businessId',
  asyncHandler(async (req, res) => {
    const businessId = requireUuid(req.params.businessId, 'businessId');
    await requireAdmin(req, businessId);
    const admin = getAdminClient();
    const [{ data: biz }, { data: payments }, { count: professionals }, { count: branches }] = await Promise.all([
      admin
        .from('businesses')
        .select('id, name, plan, subscription_status, trial_ends_at, current_period_end, extra_professionals')
        .eq('id', businessId)
        .maybeSingle(),
      admin.from('subscription_payments').select('*').eq('business_id', businessId).order('created_at', { ascending: false }).limit(24),
      admin.from('professionals').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('is_active', true),
      admin.from('branches').select('id', { count: 'exact', head: true }).eq('business_id', businessId).eq('is_active', true),
    ]);
    if (!biz) throw new HttpError(404, 'Negocio no encontrado');
    res.json({
      success: true,
      business: biz,
      usage: { branches: branches ?? 0, professionals: professionals ?? 0 },
      payments: (payments || []).filter((p: any) => p.status !== 'pending' || Date.now() - Date.parse(p.created_at) < 15 * 60_000).map(summary),
      tax_rate: env.planTaxRate,
      mode: await paymentMode(),
    });
  }),
);

// ---------------------------------------------------------------------
// Iniciar pago del plan
// ---------------------------------------------------------------------
subscriptionsRouter.post(
  '/subscriptions/:businessId/checkout',
  rateLimit({ windowMs: 60_000, max: 10, key: 'plan-checkout' }),
  asyncHandler(async (req, res) => {
    const businessId = requireUuid(req.params.businessId, 'businessId');
    const user = await requireAdmin(req, businessId);
    const mode = await paymentMode();
    if (!mode) throw new HttpError(503, 'El pago de planes en línea aún no está disponible. Escríbenos por WhatsApp para activarlo.');

    const { plan, cycle, quote, amounts } = parseQuote(req.body);
    await assertFitsPlan(businessId, plan, quote.extra);

    const admin = getAdminClient();
    const { data: biz } = await admin.from('businesses').select('name').eq('id', businessId).maybeSingle();
    const clientTransactionId = generateClientTransactionId();
    const { data: payment, error } = await admin
      .from('subscription_payments')
      .insert({
        business_id: businessId,
        created_by: user.id,
        plan,
        cycle,
        extra_professionals: quote.extra,
        environment: mode,
        client_transaction_id: clientTransactionId,
        amount_cents: amounts.amount,
        amount_with_tax_cents: amounts.amountWithTax,
        amount_without_tax_cents: amounts.amountWithoutTax,
        tax_cents: amounts.tax,
      })
      .select()
      .single();
    if (error) throw error;

    if (mode === 'mock') {
      res.json({ success: true, mode, clientTransactionId, redirectUrl: `/plan/respuesta?simulado=1&clientTransactionId=${encodeURIComponent(clientTransactionId)}` });
      return;
    }

    try {
      const payphone = await platformPayphone();
      const result = await payphone.client.prepare({
        ...amounts,
        clientTransactionId,
        storeId: payphone.storeId || null,
        reference: `Plan ${PLAN_NAMES[plan]} ${CYCLE_LABELS[cycle]} - ${biz?.name || 'ReservasEC'}`,
        email: user.email,
        responseUrl: `${env.appUrl}/plan/respuesta`,
        cancellationUrl: `${env.appUrl}/plan/respuesta?cancelado=1&clientTransactionId=${encodeURIComponent(clientTransactionId)}`,
      });
      await admin.from('subscription_payments').update({ provider_payment_id: result.paymentId }).eq('id', payment.id);
      res.json({ success: true, mode, clientTransactionId, redirectUrl: result.payWithCard });
    } catch (err) {
      await admin.from('subscription_payments').update({ status: 'failed', provider_response: { error: String(err) } }).eq('id', payment.id);
      if (err instanceof PayphoneError) {
        console.error('[planes] Prepare falló:', err.status, err.details);
        throw new HttpError(502, `PayPhone no pudo iniciar el pago: ${err.message}`);
      }
      throw err;
    }
  }),
);

// ---------------------------------------------------------------------
// Confirmación al volver de PayPhone (debe ocurrir en < 5 min)
// ---------------------------------------------------------------------
subscriptionsRouter.post(
  '/subscriptions/confirm',
  rateLimit({ windowMs: 60_000, max: 30, key: 'plan-confirm' }),
  asyncHandler(async (req, res) => {
    const clientTransactionId = requireString(req.body?.clientTransactionId, 'clientTransactionId', { max: 50 });
    const payment = await loadByTx(clientTransactionId);
    if (!payment) throw new HttpError(404, 'Pago no encontrado');
    await requireAdmin(req, payment.business_id);

    if (payment.status !== 'pending') {
      res.json({ success: true, payment: summary(payment) });
      return;
    }

    // Simulación local (sin cobro): solo si el servidor la permite
    if (payment.environment === 'mock') {
      if (!env.allowMockPayments) throw new HttpError(403, 'El modo simulación está deshabilitado');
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
      res.json({ success: true, payment: summary(updated) });
      return;
    }

    const rawId = req.body?.id;
    if (rawId === undefined || rawId === null || rawId === '' || req.body?.cancelled) {
      const returnQuery = typeof req.body?.returnQuery === 'string' ? req.body.returnQuery.slice(0, 500) : null;
      const updated = await applyResult({ clientTransactionId, approved: false, response: { cancelledByUser: Boolean(req.body?.cancelled), returnQuery } });
      res.json({ success: true, payment: summary(updated) });
      return;
    }

    const transactionId = Number(rawId);
    if (!Number.isSafeInteger(transactionId) || transactionId <= 0) throw new HttpError(400, 'Identificador de transacción inválido');

    let result;
    try {
      result = await (await platformPayphone()).client.confirm(transactionId, clientTransactionId);
    } catch (err) {
      if (err instanceof PayphoneError) {
        console.error('[planes] Confirm falló:', err.status, err.details);
        throw new HttpError(502, `No se pudo confirmar el pago con PayPhone: ${err.message}`);
      }
      throw err;
    }
    const sameTx = String(result.clientTransactionId) === clientTransactionId;
    const sameAmount = Number(result.amount) === Number(payment.amount_cents);
    const approved = isApproved(result) && sameTx && sameAmount;
    if (isApproved(result) && !approved) {
      // Hubo un cobro que no cuadra: queda pendiente de revisión, no cancelado
      console.error('[planes] Respuesta aprobada pero inconsistente', { sameTx, sameAmount, clientTransactionId });
      throw new HttpError(409, `Tu pago necesita revisión. No vuelvas a pagar: escríbenos con la referencia ${clientTransactionId}.`);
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
    res.json({ success: true, payment: summary(updated) });
  }),
);

// ---------------------------------------------------------------------
// Superadministrador: credenciales PayPhone de ReservasEC y cobros recibidos
// ---------------------------------------------------------------------
async function requireSuperadmin(req: any) {
  const user = await requireUser(req);
  if (!(await isSuperadmin(user.id))) throw new HttpError(403, 'Solo el súper administrador puede gestionar el cobro de planes');
  return user;
}

async function platformSettingsView() {
  const { data: row } = await getAdminClient().from('platform_payment_settings').select('*').eq('id', 1).maybeSingle();
  const usingEnv = !row?.token_encrypted && Boolean(env.platformPayphone.token);
  return {
    enabled: usingEnv ? true : Boolean(row?.enabled),
    environment: (usingEnv ? env.platformPayphone.environment : row?.environment || 'test') as 'test' | 'live',
    store_id: usingEnv ? env.platformPayphone.storeId : row?.store_id || '',
    has_token: Boolean(row?.token_encrypted) || usingEnv,
    source: row?.token_encrypted ? 'platform' : usingEnv ? 'env' : null,
    encryption_configured: env.paymentSecretsKey.length >= 32,
    mock_allowed: env.allowMockPayments,
    mode: await paymentMode(),
    tax_rate: env.planTaxRate,
    response_url: `${env.appUrl}/plan/respuesta`,
    domain: env.appUrl,
    updated_at: row?.updated_at || null,
  };
}

subscriptionsRouter.get(
  '/platform/plan-billing',
  asyncHandler(async (req, res) => {
    await requireSuperadmin(req);
    const { data: payments } = await getAdminClient()
      .from('subscription_payments')
      .select('*, business:businesses(name, slug)')
      .neq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(100);
    res.json({
      success: true,
      settings: await platformSettingsView(),
      payments: (payments || []).map((p: any) => ({ ...summary(p), business_name: p.business?.name || '—' })),
    });
  }),
);

subscriptionsRouter.put(
  '/platform/plan-billing',
  asyncHandler(async (req, res) => {
    const user = await requireSuperadmin(req);
    const body = req.body || {};
    const environment = body.environment;
    if (!['test', 'live'].includes(environment)) throw new HttpError(400, 'Ambiente inválido');
    const admin = getAdminClient();
    const { data: current } = await admin.from('platform_payment_settings').select('token_encrypted').eq('id', 1).maybeSingle();

    let tokenEncrypted: string | null = current?.token_encrypted ?? null;
    const newToken = optionalString(body.token, 'token', 4000);
    if (newToken) {
      if (env.paymentSecretsKey.length < 32) throw new HttpError(503, 'Falta PAYMENT_SECRETS_KEY (mínimo 32 caracteres) en el servidor');
      tokenEncrypted = encryptSecret(newToken, env.paymentSecretsKey);
    }
    if (body.clear_token === true) tokenEncrypted = null;
    const enabled = Boolean(body.enabled);
    if (enabled && !tokenEncrypted) throw new HttpError(400, 'Para activar el cobro de planes necesitas el token de PayPhone');

    const { error } = await admin.from('platform_payment_settings').upsert({
      id: 1,
      enabled,
      environment,
      store_id: optionalString(body.store_id, 'store_id', 200),
      token_encrypted: tokenEncrypted,
      updated_by: user.id,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    clearPlatformPayphoneCache();
    res.json({ success: true, settings: await platformSettingsView() });
  }),
);

// ---------------------------------------------------------------------
// Tarea diaria: planes vencidos y avisos de renovación
// ---------------------------------------------------------------------
/** Días de calendario en Ecuador que faltan para una fecha (0 = hoy). */
export const ecuadorDaysUntil = (iso: string, now = Date.now()) => {
  const day = (ms: number) => Math.floor((ms - 5 * 3600_000) / 86400_000);
  return day(Date.parse(iso)) - day(now);
};

export async function runSubscriptionJob() {
  const admin = getAdminClient();
  const report = { expired: 0, reminders: 0, errors: [] as string[] };

  const { data: expired, error } = await admin.rpc('expire_overdue_subscriptions');
  if (error) report.errors.push(`expirar: ${error.message}`);
  else report.expired = Number(expired) || 0;

  // Fin de la prueba gratuita: aviso único 5 días antes (la prueba no tiene días de gracia)
  const inFiveDays = new Date(Date.now() + 5 * 86400000).toISOString();
  const { data: trials } = await admin
    .from('businesses')
    .select('id, name, trial_ends_at, subscription_reminder_sent_for')
    .eq('subscription_status', 'trialing')
    .gt('trial_ends_at', new Date().toISOString())
    .lte('trial_ends_at', inFiveDays);
  for (const b of trials || []) {
    if (b.subscription_reminder_sent_for && b.subscription_reminder_sent_for === b.trial_ends_at) continue;
    try {
      const mail = trialEndingEmail({
        businessName: b.name,
        trialEnd: b.trial_ends_at,
        daysLeft: ecuadorDaysUntil(b.trial_ends_at),
        url: `${env.appUrl}/admin`,
      });
      await sendMail(await getBusinessAdminEmails(b.id), mail.subject, mail.html);
      await admin.from('businesses').update({ subscription_reminder_sent_for: b.trial_ends_at }).eq('id', b.id);
      report.reminders += 1;
    } catch (err: any) {
      report.errors.push(`${b.id}: ${err.message || err}`);
    }
  }

  // Aviso único 5 días antes del vencimiento (y otro si ya venció, durante la gracia)
  const soon = new Date(Date.now() + 5 * 86400000).toISOString();
  const { data: due } = await admin
    .from('businesses')
    .select('id, name, plan, current_period_end, subscription_reminder_sent_for')
    .eq('subscription_status', 'active')
    .not('current_period_end', 'is', null)
    .lte('current_period_end', soon);
  for (const b of due || []) {
    if (b.subscription_reminder_sent_for && b.subscription_reminder_sent_for === b.current_period_end) continue;
    try {
      const daysLeft = Math.ceil((Date.parse(b.current_period_end) - Date.now()) / 86400000);
      const mail = subscriptionReminderEmail({
        businessName: b.name,
        planName: PLAN_NAMES[b.plan] || b.plan,
        periodEnd: b.current_period_end,
        daysLeft,
        url: `${env.appUrl}/admin`,
      });
      await sendMail(await getBusinessAdminEmails(b.id), mail.subject, mail.html);
      await admin.from('businesses').update({ subscription_reminder_sent_for: b.current_period_end }).eq('id', b.id);
      report.reminders += 1;
    } catch (err: any) {
      report.errors.push(`${b.id}: ${err.message || err}`);
    }
  }
  return report;
}
