import React, { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, CheckCircle2, CreditCard, History, Loader2, MessageCircle, Minus, Plus } from 'lucide-react';
import { db } from '../lib/db';
import { money } from '../lib/format';
import Notice from './Notice';
import { PLAN_NAMES, PLANS, PROFESSIONAL_ADDON_PRICE, WHATSAPP_SALES, planQuote, type PlanId } from '../content/landing';
import type { Business, PlanBillingCycle, SubscriptionOverview, SubscriptionPaymentSummary } from '../types';

/** Límites de cada plan (igual que plan_limits en la base de datos). */
const LIMITS: Record<PlanId, { branches: number; professionals: number | null }> = {
  esencial: { branches: 1, professionals: 3 },
  profesional: { branches: 2, professionals: 8 },
  premium: { branches: 5, professionals: null },
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  trialing: { label: 'Prueba gratuita', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  active: { label: 'Activo', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  past_due: { label: 'Vencido', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  canceled: { label: 'Cancelado', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
};

const PAY_STATUS: Record<SubscriptionPaymentSummary['status'], { label: string; cls: string }> = {
  approved: { label: 'Aprobado', cls: 'text-emerald-300' },
  pending: { label: 'En proceso', cls: 'text-amber-300' },
  canceled: { label: 'No completado', cls: 'text-[#e2e8f0]/50' },
  failed: { label: 'Fallido', cls: 'text-red-300' },
};

const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric' }) : '—';

interface PlanPanelProps {
  business: Business;
}

export default function PlanPanel({ business }: PlanPanelProps) {
  const [data, setData] = useState<SubscriptionOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<PlanId>('profesional');
  const [cycle, setCycle] = useState<PlanBillingCycle>('monthly');
  const [extra, setExtra] = useState(0);
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    let alive = true;
    db.getSubscription(business.id)
      .then((res) => {
        if (!alive) return;
        setData(res);
        const current = (res.business.plan || 'profesional') as PlanId;
        setPlan(current);
        setExtra(current === 'premium' ? 0 : res.business.extra_professionals || 0);
      })
      .catch((e) => alive && setError(e.message || 'No se pudo cargar tu plan'));
    return () => {
      alive = false;
    };
  }, [business.id]);

  const usage = data?.usage || { branches: 0, professionals: 0 };
  const limits = LIMITS[plan];
  // Profesionales adicionales mínimos para cubrir el equipo activo
  const minExtra = limits.professionals == null ? 0 : Math.max(0, usage.professionals - limits.professionals);
  const tooManyBranches = usage.branches > limits.branches;
  const effectiveExtra = plan === 'premium' ? 0 : Math.max(extra, minExtra);

  const quote = useMemo(() => planQuote(plan, cycle, effectiveExtra), [plan, cycle, effectiveExtra]);
  const taxRate = data?.tax_rate ?? 15;
  const subtotalCents = Math.round(quote.subtotal * 100);
  const taxCents = Math.round((subtotalCents * taxRate) / 100);
  const totalCents = subtotalCents + taxCents;

  const biz = data?.business;
  const status = biz?.subscription_status || 'active';
  const badge = STATUS_BADGE[status] || STATUS_BADGE.active;
  const currentPlan = (biz?.plan || 'profesional') as PlanId;
  const periodEnd = biz?.current_period_end ? new Date(biz.current_period_end) : null;
  const trialEnd = biz?.trial_ends_at ? new Date(biz.trial_ends_at) : null;
  const trialRunning = status === 'trialing' && trialEnd != null && trialEnd.getTime() > Date.now();
  const renewing = status === 'active' && plan === currentPlan && periodEnd != null && periodEnd.getTime() > Date.now();

  const periodNote = trialRunning
    ? `Tu plan empieza cuando termine la prueba (${fmtDate(biz?.trial_ends_at)}); no pierdes días de prueba.`
    : renewing
      ? `Se suma al periodo actual: tu plan quedará pagado ${cycle === 'annual' ? 'un año' : 'un mes'} más desde el ${fmtDate(biz?.current_period_end)}.`
      : status === 'active' && periodEnd && periodEnd.getTime() > Date.now()
        ? `Al cambiar de plan, el nuevo periodo empieza hoy. Los días que quedaban del plan ${PLAN_NAMES[currentPlan]} no se acumulan.`
        : 'Tu plan se activa en cuanto se apruebe el pago.';

  const pay = async () => {
    setPaying(true);
    setError(null);
    try {
      const res = await db.startPlanCheckout(business.id, { plan, cycle, extra_professionals: effectiveExtra });
      window.location.href = res.redirectUrl;
    } catch (e: any) {
      setError(e.message || 'No se pudo iniciar el pago');
      setPaying(false);
    }
  };

  if (!data && !error) {
    return (
      <div className="py-16 text-center text-xs text-[#e2e8f0]/60" id="plan-panel">
        <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#c5a059]" />
      </div>
    );
  }

  const whatsapp = `https://wa.me/${WHATSAPP_SALES}?text=${encodeURIComponent(`Hola, quiero activar mi plan de ReservasEC para "${business.name}".`)}`;

  return (
    <div className="space-y-5 text-[#e2e8f0]" id="plan-panel">
      {/* Plan actual */}
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="font-display italic font-bold text-base text-[#c5a059] flex items-center gap-2">
            <BadgeCheck className="w-4 h-4" /> Mi Plan
          </h3>
          <p className="text-xs text-[#e2e8f0]/60 mt-0.5">
            {status === 'trialing'
              ? trialRunning
                ? `Estás en la prueba gratuita del plan Profesional hasta el ${fmtDate(biz?.trial_ends_at)}.`
                : 'Tu prueba gratuita terminó. Elige un plan para seguir recibiendo reservas.'
              : status === 'active'
                ? `Plan ${PLAN_NAMES[currentPlan]} pagado hasta el ${fmtDate(biz?.current_period_end)}.`
                : `Tu plan ${PLAN_NAMES[currentPlan]} venció. Renueva para volver a recibir reservas en línea.`}
          </p>
          <p className="text-[11px] text-[#e2e8f0]/50 mt-1">
            En uso: {usage.branches} sucursal(es) activa(s) · {usage.professionals} profesional(es) activo(s)
          </p>
        </div>
        <span className={`self-start md:self-center text-[10px] font-bold px-2.5 py-1 rounded-full border ${badge.cls}`}>{badge.label}</span>
      </div>

      {/* Periodo */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-[#2d333b] overflow-hidden" role="tablist" aria-label="Periodo de pago">
          {(
            [
              ['monthly', 'Mensual'],
              ['annual', 'Anual · 2 meses gratis'],
            ] as [PlanBillingCycle, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={cycle === key}
              onClick={() => setCycle(key)}
              className={`px-4 py-2 text-xs font-semibold ${cycle === key ? 'bg-[#c5a059] text-[#0f1115]' : 'bg-[#0f1115] text-[#e2e8f0]/70 hover:text-[#c5a059]'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-slate-500">Precios en USD + IVA ({taxRate}%).</span>
      </div>

      {/* Planes */}
      <div className="grid gap-4 md:grid-cols-3" id="plan-options">
        {PLANS.map((p) => {
          const selected = p.id === plan;
          const isCurrent = p.id === currentPlan && status === 'active';
          const l = LIMITS[p.id as PlanId];
          const blocked = usage.branches > l.branches;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setPlan(p.id as PlanId)}
              aria-pressed={selected}
              className={`text-left rounded-xl border p-4 transition-all ${
                selected ? 'border-[#c5a059] ring-2 ring-[#c5a059] bg-[#1c2128] shadow-lg' : 'border-[#2d333b] bg-[#1c2128] opacity-80 hover:opacity-100 hover:border-[#c5a059]/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-display italic font-bold text-lg text-[#c5a059]">{p.name}</span>
                {isCurrent && <span className="text-[9px] font-bold uppercase tracking-wider text-emerald-300">Tu plan</span>}
                {!isCurrent && p.highlight && <span className="text-[9px] font-bold uppercase tracking-wider text-[#c5a059]">Recomendado</span>}
              </div>
              <p className="mt-1">
                <span className="text-2xl font-bold">${cycle === 'annual' ? p.annual : p.price}</span>
                <span className="text-xs text-[#e2e8f0]/60"> {cycle === 'annual' ? '/año' : '/mes'} + IVA</span>
              </p>
              <ul className="mt-3 space-y-1 text-[11px] text-[#e2e8f0]/70">
                {p.features.slice(0, 5).map((f) => (
                  <li key={f} className="flex items-start gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[#c5a059] mt-px" /> {f}
                  </li>
                ))}
              </ul>
              {blocked && <p className="mt-2 text-[10px] text-red-300">Tienes {usage.branches} sucursales activas: este plan permite {l.branches}.</p>}
            </button>
          );
        })}
      </div>

      {/* Profesionales adicionales */}
      {plan !== 'premium' && (
        <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" id="plan-extra">
          <div className="text-xs">
            <p className="font-semibold">Profesionales adicionales</p>
            <p className="text-[#e2e8f0]/60 mt-0.5">
              El plan {PLAN_NAMES[plan]} incluye {limits.professionals}. Cada adicional cuesta ${PROFESSIONAL_ADDON_PRICE}/mes
              {cycle === 'annual' ? ` ($${PROFESSIONAL_ADDON_PRICE * 10}/año)` : ''}.
              {minExtra > 0 && ` Tienes ${usage.professionals} activos: necesitas al menos ${minExtra}.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Quitar un profesional adicional"
              onClick={() => setExtra(Math.max(minExtra, effectiveExtra - 1))}
              disabled={effectiveExtra <= minExtra}
              className="w-8 h-8 rounded-lg border border-[#2d333b] flex items-center justify-center disabled:opacity-40 hover:border-[#c5a059]/50"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-8 text-center font-mono font-bold" id="plan-extra-count">{effectiveExtra}</span>
            <button
              type="button"
              aria-label="Agregar un profesional adicional"
              onClick={() => setExtra(Math.min(50, effectiveExtra + 1))}
              className="w-8 h-8 rounded-lg border border-[#2d333b] flex items-center justify-center hover:border-[#c5a059]/50"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Resumen y pago */}
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-3" id="plan-summary">
        <div className="text-xs space-y-1.5">
          <div className="flex justify-between">
            <span className="text-[#e2e8f0]/60">Plan {PLAN_NAMES[plan]} ({cycle === 'annual' ? 'anual' : 'mensual'})</span>
            <span className="font-mono">{money(quote.base)}</span>
          </div>
          {quote.addon > 0 && (
            <div className="flex justify-between">
              <span className="text-[#e2e8f0]/60">{effectiveExtra} profesional(es) adicional(es)</span>
              <span className="font-mono">{money(quote.addon)}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-[#e2e8f0]/60">IVA {taxRate}%</span>
            <span className="font-mono">{money(taxCents / 100)}</span>
          </div>
          <div className="flex justify-between border-t border-[#2d333b] pt-2 text-sm font-bold">
            <span>Total a pagar</span>
            <span className="font-mono text-[#c5a059]" id="plan-total">{money(totalCents / 100)}</span>
          </div>
        </div>
        <p className="text-[11px] text-[#e2e8f0]/60">{periodNote}</p>

        {error && <Notice>{error}</Notice>}

        {data?.mode ? (
          <>
            <button
              type="button"
              onClick={pay}
              disabled={paying || tooManyBranches}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-50 text-[#0f1115] font-bold text-xs uppercase tracking-wider px-6 py-3 rounded-lg"
              id="plan-pay-btn"
            >
              {paying ? <Loader2 className="w-4 h-4 animate-spin" /> : <CreditCard className="w-4 h-4" />}
              {data.mode === 'mock' ? 'Simular pago' : 'Pagar con PayPhone'}
            </button>
            <p className="text-[10px] text-[#e2e8f0]/50">
              {data.mode === 'mock'
                ? 'Modo simulación: no se hace ningún cobro.'
                : data.mode === 'test'
                  ? 'PayPhone en ambiente de PRUEBAS: no se hace ningún cobro real.'
                  : 'Pagas con tarjeta o con la app PayPhone en la página segura de PayPhone. Te enviamos el comprobante por correo.'}
            </p>
          </>
        ) : (
          <a
            href={whatsapp}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs px-4 py-2.5 rounded-lg"
          >
            <MessageCircle className="w-4 h-4" /> Activar por WhatsApp
          </a>
        )}
      </div>

      {/* Historial */}
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5" id="plan-history">
        <h4 className="text-xs font-bold uppercase tracking-wider text-[#c5a059] flex items-center gap-1.5">
          <History className="w-3.5 h-3.5" /> Historial de pagos
        </h4>
        {data && data.payments.length > 0 ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[#e2e8f0]/50 text-left">
                <tr>
                  <th className="py-1.5 pr-3 font-semibold">Fecha</th>
                  <th className="py-1.5 pr-3 font-semibold">Plan</th>
                  <th className="py-1.5 pr-3 font-semibold">Periodo pagado</th>
                  <th className="py-1.5 pr-3 font-semibold text-right">Total</th>
                  <th className="py-1.5 font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody>
                {data.payments.map((p) => (
                  <tr key={p.id} className="border-t border-[#2d333b]/60">
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(p.created_at).toLocaleDateString('es-EC')}</td>
                    <td className="py-2 pr-3">
                      {p.plan_name} · {p.cycle === 'annual' ? 'anual' : 'mensual'}
                      {p.extra_professionals > 0 ? ` · +${p.extra_professionals} prof.` : ''}
                      {p.environment !== 'live' && <span className="ml-1 text-[10px] text-amber-300">({p.environment === 'mock' ? 'simulado' : 'pruebas'})</span>}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">
                      {p.status === 'approved' ? `${new Date(p.period_start!).toLocaleDateString('es-EC')} – ${new Date(p.period_end!).toLocaleDateString('es-EC')}` : '—'}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono">{money(p.amount)}</td>
                    <td className={`py-2 font-semibold ${PAY_STATUS[p.status].cls}`}>{PAY_STATUS[p.status].label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-xs text-[#e2e8f0]/50">Aún no tienes pagos registrados.</p>
        )}
      </div>
    </div>
  );
}
