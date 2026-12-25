import React, { useEffect, useState } from 'react';
import { BadgeCheck, ExternalLink, KeyRound, Loader2, RefreshCw, Save, Wallet } from 'lucide-react';
import { db } from '../lib/db';
import { money } from '../lib/format';
import Notice from './Notice';
import PasswordInput from './PasswordInput';
import { PlatformBillingOverview, PlatformBillingSettings } from '../types';

const inputClass =
  'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none disabled:opacity-50';

const STATUS: Record<string, { label: string; cls: string }> = {
  approved: { label: 'Aprobado', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  canceled: { label: 'Cancelado', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  failed: { label: 'Fallido', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  pending: { label: 'Pendiente', cls: 'text-[#e2e8f0]/70 border-[#2d333b]' },
};

const MODE_LABEL: Record<string, string> = {
  live: 'Cobros reales (PayPhone producción)',
  test: 'PayPhone pruebas (sin dinero real)',
  mock: 'Simulación (solo en desarrollo)',
};

/**
 * Súper administrador: credenciales PayPhone de ReservasEC con las que los negocios
 * pagan su plan desde "Mi Plan", y listado de los cobros recibidos.
 */
export default function PlanBillingPanel() {
  const [data, setData] = useState<PlatformBillingOverview | null>(null);
  const [form, setForm] = useState<Pick<PlatformBillingSettings, 'enabled' | 'environment' | 'store_id'> | null>(null);
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      const res = await db.getPlatformBilling();
      setData(res);
      setForm({ enabled: res.settings.enabled, environment: res.settings.environment, store_id: res.settings.store_id });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    try {
      setSaving(true);
      setMessage(null);
      const settings = await db.savePlatformBilling({ ...form, token: token || undefined });
      setData((d) => (d ? { ...d, settings } : d));
      setToken('');
      setMessage({
        type: 'ok',
        text: settings.mode === 'live' || settings.mode === 'test'
          ? `Guardado. Los negocios ya pueden pagar su plan: ${MODE_LABEL[settings.mode]}.`
          : 'Guardado. El cobro de planes está desactivado.',
      });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  if (loading && !data) {
    return <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-[#c5a059] animate-spin" /></div>;
  }
  if (!data || !form) return message ? <Notice>{message.text}</Notice> : null;

  const s = data.settings;
  const approved = data.payments.filter((p) => p.status === 'approved' && p.environment === 'live');
  const collected = approved.reduce((sum, p) => sum + p.amount, 0);

  return (
    <div className="space-y-5 text-[#e2e8f0]" id="plan-billing-panel">
      {message && (
        <p className={`text-xs rounded-xl p-3 border bg-[#1c2128] font-semibold ${message.type === 'ok' ? 'border-emerald-500/60 text-emerald-300' : 'border-red-500/60 text-red-300'}`}>
          {message.text}
        </p>
      )}

      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
        <BadgeCheck className={`w-5 h-5 ${s.mode === 'live' ? 'text-emerald-400' : s.mode ? 'text-amber-300' : 'text-red-300'}`} />
        <span>
          Estado actual del cobro de planes: <strong>{s.mode ? MODE_LABEL[s.mode] : 'No disponible (los negocios ven el contacto por WhatsApp)'}</strong>
        </span>
        {s.source === 'env' && <span className="text-[#e2e8f0]/70">· credenciales tomadas de las variables del servidor</span>}
      </div>

      <form onSubmit={save} className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2"><Wallet className="w-4 h-4 text-[#c5a059]" /> Cuenta PayPhone de ReservasEC</h3>
            <p className="text-micro text-[#e2e8f0]/70 mt-1">
              Con esta cuenta se cobran los planes a los negocios desde "Mi Plan". Es distinta de la cuenta PayPhone de cada negocio, que cobra a sus clientes.
            </p>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={form.enabled}
              onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              className="accent-[#c5a059] w-4 h-4"
            />
            Activar cobro de planes
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Ambiente</label>
            <select aria-label="Ambiente"
              value={form.environment}
              onChange={(e) => setForm({ ...form, environment: e.target.value as 'test' | 'live' })}
              className={inputClass}
            >
              <option value="live">PayPhone PRODUCCIÓN (cobros reales)</option>
              <option value="test">PayPhone PRUEBAS (sin dinero real)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Store ID</label>
            <input aria-label="Store ID"
              value={form.store_id}
              onChange={(e) => setForm({ ...form, store_id: e.target.value })}
              placeholder="De PayPhone Developer › Credenciales"
              className={inputClass}
            />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70 flex items-center gap-1">
              <KeyRound className="w-3 h-3" /> Token de PayPhone
            </label>
            <PasswordInput aria-label="Token de PayPhone"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={s.source === 'platform' ? '•••••••• (guardado y cifrado; escribe uno nuevo para reemplazarlo)' : 'Pega aquí el token de la aplicación PayPhone de ReservasEC'}
              className={inputClass}
              autoComplete="off"
            />
            <p className="text-micro text-[#e2e8f0]/70">
              El token se cifra en el servidor (AES-256) y nunca vuelve al navegador. En PayPhone Developer, en la aplicación de ReservasEC, registra el dominio{' '}
              <span className="font-mono text-[#c5a059]">{s.domain}</span> y la URL de respuesta <span className="font-mono text-[#c5a059]">{s.response_url}</span>
            </p>
            {!s.encryption_configured && <Notice>El servidor no tiene PAYMENT_SECRETS_KEY: no se podrá guardar el token.</Notice>}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#2d333b]">
          <span className="text-micro text-[#e2e8f0]/70">
            A los precios de los planes se les suma IVA {s.tax_rate} %.{' '}
            <a href="https://docs.payphone.app/boton-de-pago-por-redireccion" target="_blank" rel="noreferrer" className="text-[#c5a059] hover:underline inline-flex items-center gap-1">
              Guía de PayPhone <ExternalLink className="w-3 h-3" />
            </a>
          </span>
          <button
            type="submit"
            disabled={saving}
            className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5"
          >
            <Save className="w-3.5 h-3.5" /> {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </form>

      <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold">Planes cobrados</h3>
          <div className="flex items-center gap-3 text-micro">
            <span className="text-[#e2e8f0]/70">Cobrado en producción: <strong className="text-emerald-300 font-mono">{money(collected)}</strong></span>
            <button onClick={load} className="text-[#c5a059] hover:underline flex items-center gap-1"><RefreshCw className="w-3 h-3" /> Actualizar</button>
          </div>
        </div>
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-xs text-left">
            <thead className="text-micro uppercase tracking-wider text-[#e2e8f0]/70">
              <tr>
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Negocio</th>
                <th className="py-2 pr-3">Plan</th>
                <th className="py-2 pr-3 text-right">Monto</th>
                <th className="py-2 pr-3">Estado</th>
                <th className="py-2">Vigencia</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2d333b]">
              {data.payments.map((p) => (
                <tr key={p.id} className="text-[#e2e8f0]/85">
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">{new Date(p.created_at).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="py-2 pr-3">{p.business_name}</td>
                  <td className="py-2 pr-3">
                    {p.plan_name} {p.cycle === 'annual' ? 'anual' : 'mensual'}
                    {p.extra_professionals > 0 && <span className="block text-micro text-[#e2e8f0]/70">+{p.extra_professionals} profesional(es)</span>}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono">
                    {money(p.amount)}
                    <span className="block text-micro text-[#e2e8f0]/70">
                      {p.environment === 'live' ? 'real' : p.environment === 'test' ? 'prueba' : 'simulado'}
                      {p.authorization_code ? ` · aut. ${p.authorization_code}` : ''}
                    </span>
                  </td>
                  <td className="py-2 pr-3">
                    <span className={`px-2 py-0.5 rounded-full border text-micro font-bold ${(STATUS[p.status] || STATUS.pending).cls}`}>{(STATUS[p.status] || STATUS.pending).label}</span>
                  </td>
                  <td className="py-2 font-mono whitespace-nowrap text-micro">
                    {p.period_end ? `hasta ${new Date(p.period_end).toLocaleDateString('es-EC')}` : '—'}
                  </td>
                </tr>
              ))}
              {data.payments.length === 0 && (
                <tr><td colSpan={6} className="py-4 text-[#e2e8f0]/70">Aún no hay planes cobrados.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
