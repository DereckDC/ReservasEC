import React, { useState } from 'react';
import { Loader2, Save } from 'lucide-react';
import { db } from '../lib/db';
import { Business, BusinessPlan, SubscriptionStatus } from '../types';
import { PROFESSIONAL_ADDON_PRICE } from '../content/landing';

const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  trialing: 'En prueba',
  active: 'Activo',
  past_due: 'Pago pendiente',
  canceled: 'Cancelado',
};

const selectClass = 'w-full text-[11px] bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-1.5';
const toDateInput = (iso?: string | null) => (iso ? iso.slice(0, 10) : '');
const addDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

/** Controles del Súper Admin: plan, estado de la suscripción, fin de prueba/periodo y límites especiales. */
export default function SubscriptionControls({ business, onSaved }: { business: Business; onSaved: () => void }) {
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

  const save = async () => {
    try {
      setSaving(true);
      setMsg(null);
      await db.updateSubscription(business.id, {
        plan: form.plan,
        subscription_status: form.subscription_status,
        trial_ends_at: form.trial_ends_at ? `${form.trial_ends_at}T23:59:59-05:00` : null,
        current_period_end: form.current_period_end ? `${form.current_period_end}T23:59:59-05:00` : null,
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
    <div className="bg-[#0f1115]/40 border-t border-[#2d333b] p-4 space-y-2 text-[11px]" onClick={(e) => e.stopPropagation()}>
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className="block text-[9px] uppercase font-bold text-[#e2e8f0]/50 mb-0.5">Plan</span>
          <select value={form.plan} onChange={(e) => setForm({ ...form, plan: e.target.value as BusinessPlan })} className={selectClass}>
            <option value="esencial">Esencial</option>
            <option value="profesional">Profesional</option>
            <option value="premium">Premium</option>
          </select>
        </label>
        <label>
          <span className="block text-[9px] uppercase font-bold text-[#e2e8f0]/50 mb-0.5">Estado</span>
          <select value={form.subscription_status} onChange={(e) => setForm({ ...form, subscription_status: e.target.value as SubscriptionStatus })} className={selectClass}>
            {(Object.keys(STATUS_LABELS) as SubscriptionStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
          </select>
        </label>
        {form.subscription_status === 'trialing' ? (
          <label className="col-span-2">
            <span className="block text-[9px] uppercase font-bold text-[#e2e8f0]/50 mb-0.5">Fin de la prueba</span>
            <div className="flex gap-1.5">
              <input type="date" value={form.trial_ends_at} onChange={(e) => setForm({ ...form, trial_ends_at: e.target.value })} className={selectClass} />
              <button type="button" onClick={() => setForm({ ...form, trial_ends_at: addDays(7) })} className="shrink-0 px-2 rounded-lg border border-[#2d333b] hover:border-[#c5a059]/50">+7 días</button>
            </div>
          </label>
        ) : (
          <label className="col-span-2">
            <span className="block text-[9px] uppercase font-bold text-[#e2e8f0]/50 mb-0.5">Pagado hasta</span>
            <div className="flex gap-1.5">
              <input type="date" value={form.current_period_end} onChange={(e) => setForm({ ...form, current_period_end: e.target.value })} className={selectClass} />
              <button type="button" onClick={() => setForm({ ...form, current_period_end: addDays(30) })} className="shrink-0 px-2 rounded-lg border border-[#2d333b] hover:border-[#c5a059]/50">+1 mes</button>
              <button type="button" onClick={() => setForm({ ...form, current_period_end: addDays(365) })} className="shrink-0 px-2 rounded-lg border border-[#2d333b] hover:border-[#c5a059]/50">+1 año</button>
            </div>
          </label>
        )}
        <label>
          <span className="block text-[9px] uppercase font-bold text-[#e2e8f0]/50 mb-0.5">Sucursales (especial)</span>
          <input type="number" min={1} placeholder="Según plan" value={form.max_branches_override} onChange={(e) => setForm({ ...form, max_branches_override: e.target.value })} className={selectClass} />
        </label>
        <label>
          <span className="block text-[9px] uppercase font-bold text-[#e2e8f0]/50 mb-0.5">Profesionales adicionales</span>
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
