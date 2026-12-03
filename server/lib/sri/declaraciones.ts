/**
 * Preparación automática de declaraciones de IVA y recordatorios de vencimiento.
 * El SRI no expone una API para presentar el formulario 104: la plataforma calcula los valores
 * a partir de las facturas autorizadas y el dueño los presenta en SRI en línea.
 */
import { env } from '../../env.js';
import { escapeHtml, sendMail } from '../email.js';
import { getAdminClient, getBusinessAdminEmails } from '../supabase.js';
import { casilleros104, periodosDeclaracion } from './calendario.js';
import { loadTaxSettings, sendToSri, todayEcuador, type TaxSettingsRow } from './service.js';

/** Calcula (o recalcula) el resumen de cada periodo y lo guarda en tax_declarations. */
export async function syncDeclarations(businessId: string, settings?: TaxSettingsRow | null) {
  const admin = getAdminClient();
  const cfg = settings ?? (await loadTaxSettings(businessId));
  if (!cfg?.ruc) return [];

  const periodos = periodosDeclaracion(cfg.ruc, cfg.regimen, new Date(), 6);
  const { data: existing } = await admin
    .from('tax_declarations')
    .select('period_key, status')
    .eq('business_id', businessId)
    .eq('form', '104');
  const declared = new Set((existing || []).filter((d) => d.status === 'declared').map((d) => d.period_key));

  for (const periodo of periodos) {
    if (declared.has(periodo.key)) continue; // no recalcular lo ya declarado
    const { data: summary, error } = await admin.rpc('tax_period_summary', {
      p_business_id: businessId,
      p_from: periodo.from,
      p_to: periodo.to,
    });
    if (error) throw error;
    const { error: upsertError } = await admin.from('tax_declarations').upsert(
      {
        business_id: businessId,
        form: '104',
        period_key: periodo.key,
        period_from: periodo.from,
        period_to: periodo.to,
        due_date: periodo.dueDate,
        summary: { ...summary, label: periodo.label, casilleros: casilleros104(summary as any) },
      },
      { onConflict: 'business_id,form,period_key' },
    );
    if (upsertError) throw upsertError;
  }

  const { data } = await admin
    .from('tax_declarations')
    .select('*')
    .eq('business_id', businessId)
    .order('period_from', { ascending: false });
  return data || [];
}

/**
 * Tarea programada (diaria):
 * 1) reintenta facturas pendientes de autorización,
 * 2) recalcula las declaraciones,
 * 3) envía recordatorios de vencimiento a los dueños.
 */
export async function runTaxJob() {
  const admin = getAdminClient();
  const { data: businesses, error } = await admin.from('business_tax_settings').select('*').eq('enabled', true);
  if (error) throw error;
  const report = { businesses: 0, invoicesRetried: 0, reminders: 0, errors: [] as string[] };

  for (const settings of (businesses || []) as TaxSettingsRow[]) {
    report.businesses += 1;
    try {
      const { data: pending } = await admin
        .from('electronic_invoices')
        .select('*')
        .eq('business_id', settings.business_id)
        .in('status', ['signed', 'received'])
        .limit(50);
      for (const invoice of pending || []) {
        await sendToSri(invoice);
        report.invoicesRetried += 1;
      }

      const declarations = await syncDeclarations(settings.business_id, settings);
      const today = todayEcuador();
      for (const d of declarations) {
        if (d.status !== 'pending' || d.reminder_sent_at) continue;
        if (d.period_to >= today) continue; // el periodo aún no cierra
        const daysLeft = Math.round((Date.parse(d.due_date) - Date.parse(today)) / 86400000);
        if (daysLeft > settings.reminder_days || daysLeft < -30) continue;
        await sendDeclarationReminder(settings, d, daysLeft);
        await admin.from('tax_declarations').update({ reminder_sent_at: new Date().toISOString() }).eq('id', d.id);
        report.reminders += 1;
      }
    } catch (err: any) {
      report.errors.push(`${settings.business_id}: ${err.message || err}`);
    }
  }
  return report;
}

async function sendDeclarationReminder(settings: TaxSettingsRow, declaration: any, daysLeft: number) {
  const emails = await getBusinessAdminEmails(settings.business_id);
  if (!emails.length) return;
  const s = declaration.summary || {};
  const when = daysLeft < 0 ? `venció hace ${Math.abs(daysLeft)} días` : daysLeft === 0 ? 'vence HOY' : `vence en ${daysLeft} días`;
  await sendMail(
    emails,
    `Declaración de IVA ${s.label || declaration.period_key}: ${when}`,
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#333;max-width:560px">
      <h2 style="color:#c5a059">Tu declaración de IVA está lista</h2>
      <p>La declaración del periodo <strong>${escapeHtml(s.label || declaration.period_key)}</strong> (RUC ${escapeHtml(settings.ruc)}) ${when} (<strong>${escapeHtml(declaration.due_date)}</strong>).</p>
      <table style="border-collapse:collapse;width:100%">
        ${(s.casilleros || [])
          .map((c: any) => `<tr><td style="padding:4px 8px;border-bottom:1px solid #eee">${escapeHtml(c.casillero)}</td><td style="padding:4px 8px;border-bottom:1px solid #eee">${escapeHtml(c.descripcion)}</td><td style="padding:4px 8px;border-bottom:1px solid #eee;text-align:right">$${Number(c.valor).toFixed(2)}</td></tr>`)
          .join('')}
      </table>
      <p>Facturas autorizadas: ${Number(s.invoices || 0)}. ${Number(s.attended_without_invoice || 0) > 0 ? `<strong>Atención:</strong> ${s.attended_without_invoice} citas atendidas no tienen factura.` : ''}</p>
      <p>Revisa el detalle en tu panel (${escapeHtml(env.appUrl)}/admin → Facturación SRI) y preséntala en srienlinea.sri.gob.ec.</p>
      <p style="font-size:12px;color:#777">Valores de referencia calculados con tus facturas electrónicas autorizadas. Verifícalos con tu contador.</p>
    </div>`,
  );
}
