import React, { useState } from 'react';
import { CalendarPlus, Loader2, Save } from 'lucide-react';
import { db } from '../lib/db';
import { askConfirm, showNotice } from '../lib/dialogs';
import { formatDateLong } from '../lib/format';
import { canExtendTrial, ecuadorDate, endOfEcuadorDay, extendTrialDate, MAX_TRIAL_DAYS, TRIAL_PRESETS } from '../lib/trial';
import { Business, BusinessPlan, SubscriptionStatus } from '../types';
import { PROFESSIONAL_ADDON_PRICE } from '../content/landing';

const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'En prueba',
  active: 'Activo',
  past_due: 'Pago pendiente',
  canceled: 'Cancelado',
};

const selectClass = 'w-full text-micro bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-1.5';
const toDateInput = (iso?: string | null) => (iso ? ecuadorDate(iso) : '');
const addDays = (days: number) => ecuadorDate(Date.now() + days * 86400000);

/** Controles del Súper Admin: plan, estado de la suscripción, fin de prueba/periodo y límites especiales. */
export default function SubscriptionControls({ business, onSaved }: { business: Business; onSaved: () => void | Promise<void> }) {
  const [form, setForm] = useState({
    plan: (business.plan || 'profesional') as BusinessPlan,
    subscription_status: (business.subscription_status || 'active') as SubscriptionStatus,
    trial_ends_at: toDateInput(business.trial_ends_at),
    current_period_end: toDateInput(business.current_period_end),
    max_branches_override: business.max_branches_override ?? '',
    extra_professionals: business.extra_professionals ?? 0,
  });
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const [customDays, setCustomDays] = useState('');
  const custom = Number(customDays);
  const customValid = Number.isInteger(custom) && custom >= 1 && custom <= MAX_TRIAL_DAYS;
  const trialRunning = business.subscription_status === 'trialing' && Boolean(business.trial_ends_at) && Date.parse(business.trial_ends_at!) > Date.now();

  const giveTrial = async (days: number) => {
    const date = extendTrialDate(business.trial_ends_at, days);
    const label = days === 1 ? '1 día' : `${days} días`;
    const ok = await askConfirm({
      title: `¿Dar ${label} de prueba a ${business.name}?`,
      message: `${trialRunning ? 'Se suman a los días que le quedan' : 'Empiezan a contar hoy'}. Su prueba terminará el ${formatDateLong(date)} de ${date.slice(0, 4)}.`,
      confirmLabel: `Dar ${label}`,
    });
    if (!ok) return;
    try {
      setSaving(true);
      setMsg(null);
      await db.setTrialEnd(business.id, endOfEcuadorDay(date));
      setForm((prev) => ({ ...prev, subscription_status: 'trialing', trial_ends_at: date }));
      setCustomDays('');
      // Se espera la recarga: el siguiente aumento debe partir de la fecha nueva
      await onSaved();
      showNotice(`${business.name}: prueba hasta el ${formatDateLong(date)} de ${date.slice(0, 4)}.`, 'success');
    } catch (err: any) {
      showNotice(err.message || 'No se pudo dar más días de prueba.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    try {
      setSaving(true);
      setMsg(null);
      await db.updateSubscription(business.id, {
        plan: form.plan,
        subscription_status: form.subscription_status,
        trial_ends_at: form.trial_ends_at ? endOfEcuadorDay(form.trial_ends_at) : null,
        current_period_end: form.current_period_end ? endOfEcuadorDay(form.current_period_end) : null,
        max_branches_override: form.max_branches_override === '' ? null : Number(form.max_branches_override),
        extra_professionals: form.plan === 'premium' ? 0 : Math.max(0, Number(form.extra_professionals) || 0),
      });
      setMsg('Guardado');
      onSaved();
    } catch (err: any) {
      setMsg(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-[#0f1115]/40 border-t border-[#2d333b] p-4 space-y-2 text-micro text-[#e2e8f0]" onClick={(e) => e.stopPropagation()}>
      {canExtendTrial(business) ? (
        <fieldset disabled={saving} className="border border-[#c5a059]/40 rounded-lg p-3 space-y-2 disabled:opacity-60">
          <legend className="px-1 font-bold text-xs text-[#c5a059] flex items-center gap-1.5">
            <CalendarPlus className="w-3.5 h-3.5" /> Dar días de prueba
          </legend>
          <p className="text-xs text-[#e2e8f0]/80">
            {trialRunning
              ? `En prueba hasta el ${formatDateLong(ecuadorDate(business.trial_ends_at!))} de ${ecuadorDate(business.trial_ends_at!).slice(0, 4)}.`
              : 'No tiene una prueba vigente: los días cuentan desde hoy.'}
          </p>
          <div className="grid grid-cols-3 gap-2">
            {TRIAL_PRESETS.map((days) => (
              <button key={days} type="button" onClick={() => giveTrial(days)} className="py-2 rounded-lg border border-[#c5a059]/50 text-xs font-bold text-[#c5a059] hover:bg-[#c5a059]/10 cursor-pointer">
                +{days} días
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_TRIAL_DAYS}
              value={customDays}
              onChange={(e) => setCustomDays(e.target.value)}
              aria-label="Otra cantidad de días de prueba"
              placeholder="Otra cantidad"
              className={`${selectClass} flex-1 min-w-0 px-2.5`}
            />
            <button type="button" disabled={!customValid} onClick={() => giveTrial(custom)} className="shrink-0 px-4 py-2 rounded-lg border border-[#c5a059]/50 text-xs font-bold text-[#c5a059] hover:bg-[#c5a059]/10 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed">
              Dar días
            </button>
          </div>
          {customDays !== '' && !customValid && <p className="text-amber-300">Escribe un número de 1 a {MAX_TRIAL_DAYS}.</p>}
        </fieldset>
      ) : (
        <p className="text-[#e2e8f0]/70">Tiene un plan activo. Para darle más días, cambia «Pagado hasta».</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="block text-micro uppercase font-bold text-[#e2e8f0]/70 mb-0.5">Plan</span>
          <select value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value as BusinessPlan })} className={selectClass}>
            <option value="esencial">Esencial</option>
            <option value="profesional">Profesional</option>
            <option value="premium">Premium</option>
          </select>
        </label>
        <label>
          <span className="block text-micro uppercase font-bold text-[#e2e8f0]/70 mb-0.5">Estado</span>
          <select value={form.subscription_status} onChange={(e) => setForm({ ...form, subscription_status: e.target.value as SubscriptionStatus })} className={selectClass}>
            {(Object.keys(STATUS_LABELS) as SubscriptionStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </select>
        </label>
        {form.subscription_status === 'trialing' ? (
          <label className="col-span-2">
            <span className="block text-micro uppercase font-bold text-[#e2e8f0]/70 mb-0.5">Fin de la prueba</span>
            <div className="flex gap-1.5">
              <input type="date" value={form.trial_ends_at} onChange={(e) => setForm({ ...form, trial_ends_at: e.target.value })} className={selectClass} />
            </div>
          </label>
        ) : (
          <label className="col-span-2">
            <span className="block text-micro uppercase font-bold text-[#e2e8f0]/70 mb-0.5">Pagado hasta</span>
            <div className="flex gap-1.5">
              <input type="date" value={form.current_period_end} onChange={(e) => setForm({ ...form, current_period_end: e.target.value })} className={selectClass} />
              <button type="button" onClick={() => setForm({ ...form, current_period_end: addDays(30) })} className="shrink-0 px-2 rounded-lg border border-[#2d333b] hover:border-[#c5a059]/50">+1 mes</button>
              <button type="button" onClick={() => setForm({ ...form, current_period_end: addDays(365) })} className="shrink-0 px-2 rounded-lg border border-[#2d333b] hover:border-[#c5a059]/50">+1 año</button>
            </div>
          </label>
        )}
        <label>
          <span className="block text-micro uppercase font-bold text-[#e2e8f0]/70 mb-0.5">Sucursales (especial)</span>
          <input type="number" min={1} placeholder="Según plan" value={form.max_branches_override} onChange={(e) => setForm({ ...form, max_branches_override: e.target.value })} className={selectClass} />
        </label>
        <label>
          <span className="block text-micro uppercase font-bold text-[#e2e8f0]/70 mb-0.5">Profesionales adicionales</span>
          <input type="number" min={0} disabled={form.plan === 'premium'} value={form.plan === 'premium' ? 0 : form.extra_professionals} onChange={(e) => setForm({ ...form, extra_professionals: Number(e.target.value) })} className={selectClass} title={`+$${PROFESSIONAL_ADDON_PRICE}/mes cada uno`} />
        </label>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={msg === 'Guardado' ? 'text-emerald-400' : 'text-red-300'}>{msg}</span>
        <button type="button" onClick={save} disabled={saving} className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold px-3 py-1.5 rounded-lg flex items-center gap-1">
          {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />} Guardar suscripción
        </button>
      </div>
    </div>
  );
}
