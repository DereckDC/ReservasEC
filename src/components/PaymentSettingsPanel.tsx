import React, { useEffect, useState } from 'react';
import { CreditCard, ExternalLink, KeyRound, Loader2, RotateCcw, Save, ShieldCheck } from 'lucide-react';
import { db } from '../lib/db';
import ConfirmDialog from './ConfirmDialog';
import Notice from './Notice';
import PasswordInput from './PasswordInput';
import { money } from '../lib/format';
import { Payment, PaymentEnvironment, PaymentSettings, Service } from '../types';

interface PaymentSettingsPanelProps {
  businessId: string;
  services: Service[];
  onServicesChanged: () => void;
}

const ENV_LABELS: Record<PaymentEnvironment, string> = {
  mock: 'Simulación (sin cobro, para probar)',
  test: 'PayPhone PRUEBAS',
  live: 'PayPhone PRODUCCIÓN (cobros reales)',
};

const PAYMENT_STATUS: Record<Payment['status'], { label: string; cls: string }> = {
  created: { label: 'Iniciado', cls: 'text-[#e2e8f0]/70 border-[#2d333b]' },
  approved: { label: 'Aprobado', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  canceled: { label: 'Cancelado', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  failed: { label: 'Fallido', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  refunded: { label: 'Reembolsado', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
};

const inputClass =
  'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

export default function PaymentSettingsPanel({ businessId, services, onServicesChanged }: PaymentSettingsPanelProps) {
  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [token, setToken] = useState('');
  const [payments, setPayments] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [refundTarget, setRefundTarget] = useState<Payment | null>(null);

  const load = async () => {
    try {
      setLoading(true);
      const [s, p] = await Promise.all([db.getPaymentSettings(businessId), db.getPayments(businessId)]);
      setSettings(s);
      setPayments(p);
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (businessId) load();
  }, [businessId]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      setSaving(true);
      setMessage(null);
      const saved = await db.savePaymentSettings(businessId, {
        enabled: settings.enabled,
        environment: settings.environment,
        store_id: settings.store_id,
        tax_rate: settings.tax_rate,
        prices_include_tax: settings.prices_include_tax,
        payment_window_minutes: settings.payment_window_minutes,
        token: token || undefined,
      });
      setSettings(saved);
      setToken('');
      setMessage({ type: 'ok', text: 'Configuración de pagos guardada.' });
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setSaving(false);
    }
  };

  const updateServiceMode = async (service: Service, payment_mode: Service['payment_mode'], deposit_percent?: number) => {
    try {
      await db.updateService(service.id, { payment_mode, deposit_percent: deposit_percent ?? service.deposit_percent ?? 50 });
      onServicesChanged();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    }
  };

  const refund = async (payment: Payment) => {
    setRefundTarget(null);
    try {
      setRefundingId(payment.id);
      await db.refundPayment(payment.id);
      setMessage({ type: 'ok', text: 'Pago reembolsado y cita cancelada.' });
      await load();
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message });
    } finally {
      setRefundingId(null);
    }
  };

  if (loading && !settings) {
    return <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-[#c5a059] animate-spin" /></div>;
  }

  return (
    <div className="space-y-5 text-[#e2e8f0]" id="payment-settings-panel">
      <ConfirmDialog
        open={Boolean(refundTarget)}
        title={refundTarget ? `¿Reembolsar ${money(refundTarget.amount_cents / 100)}?` : ''}
        tone="danger"
        confirmLabel="Sí, reembolsar"
        onCancel={() => setRefundTarget(null)}
        onConfirm={() => refundTarget && refund(refundTarget)}
      >
        <p>El dinero vuelve a la tarjeta del cliente y la cita se cancela.</p>
        <p>PayPhone solo permite reembolsos el mismo día del pago (hasta las 23:59). Después, debes anularlo desde PayPhone Business.</p>
      </ConfirmDialog>
      {message && (
        <p className={`text-xs rounded-xl p-3 border ${message.type === 'ok' ? 'bg-[#1c2128] border-emerald-500/60 text-emerald-300 font-semibold' : 'bg-[#1c2128] border-red-500/60 text-red-300 font-semibold'}`}>
          {message.text}
        </p>
      )}

      {settings && (
        <form onSubmit={save} className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold flex items-center gap-2"><CreditCard className="w-4 h-4 text-[#c5a059]" /> Pagos en línea con PayPhone</h3>
              <p className="text-micro text-[#e2e8f0]/70 mt-1">
                Cobra abonos o el total al momento de reservar. Reduce inasistencias y asegura tus ingresos.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={settings.enabled}
                onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })}
                className="accent-[#c5a059] w-4 h-4"
              />
              Activar cobros
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Ambiente</label>
              <select aria-label="Ambiente"
                value={settings.environment}
                onChange={(e) => setSettings({ ...settings, environment: e.target.value as PaymentEnvironment })}
                className={inputClass}
              >
                {(Object.keys(ENV_LABELS) as PaymentEnvironment[])
                  .filter((env) => env !== 'mock' || settings.mock_allowed || settings.environment === 'mock')
                  .map((env) => <option key={env} value={env}>{ENV_LABELS[env]}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Store ID (opcional)</label>
              <input aria-label="Store ID (opcional)"
                value={settings.store_id}
                onChange={(e) => setSettings({ ...settings, store_id: e.target.value })}
                placeholder="De PayPhone Developer › Credenciales"
                className={inputClass}
                disabled={settings.environment === 'mock'}
              />
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70 flex items-center gap-1">
                <KeyRound className="w-3 h-3" /> Token de PayPhone
              </label>
              <PasswordInput aria-label="Token de PayPhone"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={settings.has_token ? '•••••••• (guardado y cifrado; escribe uno nuevo para reemplazarlo)' : 'Pega aquí el token de tu aplicación PayPhone'}
                className={inputClass}
                disabled={settings.environment === 'mock'}
                autoComplete="off"
              />
              <p className="text-micro text-[#e2e8f0]/70">
                El token se cifra en el servidor (AES-256) y nunca vuelve al navegador. En PayPhone Developer registra este dominio web
                y la URL de respuesta: <span className="font-mono text-[#c5a059]">{settings.response_url}</span>
              </p>
              {!settings.encryption_configured && settings.environment !== 'mock' && (
                <Notice>El servidor no tiene PAYMENT_SECRETS_KEY: no se podrán guardar tokens.</Notice>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Tarifa de IVA (%)</label>
              <input aria-label="Tarifa de IVA (%)"
                type="number" min={0} max={100} step="0.01"
                value={settings.tax_rate}
                onChange={(e) => setSettings({ ...settings, tax_rate: Number(e.target.value) })}
                className={inputClass}
              />
              <label className="flex items-center gap-2 text-micro text-[#e2e8f0]/70 mt-1">
                <input
                  type="checkbox"
                  checked={settings.prices_include_tax}
                  onChange={(e) => setSettings({ ...settings, prices_include_tax: e.target.checked })}
                  className="accent-[#c5a059]"
                />
                Mis precios ya incluyen IVA
              </label>
            </div>
            <div className="space-y-1.5">
              <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Tiempo para pagar (minutos)</label>
              <input aria-label="Tiempo para pagar (minutos)"
                type="number" min={5} max={60}
                value={settings.payment_window_minutes}
                onChange={(e) => setSettings({ ...settings, payment_window_minutes: Number(e.target.value) })}
                className={inputClass}
              />
              <p className="text-micro text-[#e2e8f0]/70">Si el cliente no paga en este tiempo, el horario se libera.</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#2d333b]">
            <a
              href="https://docs.payphone.app/boton-de-pago-por-redireccion"
              target="_blank" rel="noreferrer"
              className="text-micro text-[#c5a059] hover:underline flex items-center gap-1"
            >
              Guía de PayPhone <ExternalLink className="w-3 h-3" />
            </a>
            <button
              type="submit"
              disabled={saving}
              className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </form>
      )}

      <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5">
        <h3 className="text-sm font-bold flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-[#c5a059]" /> Cobro por servicio</h3>
        <p className="text-micro text-[#e2e8f0]/70 mt-1">Elige qué servicios se pagan en línea al reservar.</p>
        <ul className="mt-2 text-micro text-[#e2e8f0]/70 space-y-0.5 list-disc pl-4">
          <li><strong className="text-[#e2e8f0]/70">Abono:</strong> el cliente paga un porcentaje (por defecto 50 %) y el saldo se cobra en el local o lo paga en línea desde "Mis reservas". En Agenda verás el saldo pendiente y podrás marcarlo como pagado.</li>
          <li>Al cliente se le informa antes de pagar que solo tiene reembolso si cancela dentro de las 24 h siguientes a su pago; después, el pago o abono no se devuelve. Para reembolsar usa "Reembolsar" en el historial (el mismo día del pago) o anúlalo desde PayPhone Business.</li>
        </ul>
        <div className="mt-4 divide-y divide-[#2d333b]">
          {services.map((s) => (
            <div key={s.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
              <div className="min-w-0">
                <span className="text-xs font-semibold block truncate">{s.name}</span>
                <span className="text-micro text-[#e2e8f0]/70 font-mono">{money(s.price)} · {s.duration_minutes} min</span>
              </div>
              <div className="flex items-center gap-2">
                <select aria-label={`Cobro en línea de ${s.name}`}
                  value={s.payment_mode || 'none'}
                  onChange={(e) => updateServiceMode(s, e.target.value as Service['payment_mode'])}
                  className="text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg px-2 py-1.5"
                >
                  <option value="none">Paga en el local</option>
                  <option value="deposit">Abono en línea</option>
                  <option value="full">Pago total en línea</option>
                </select>
                {s.payment_mode === 'deposit' && (
                  <div className="flex items-center gap-1">
                    <input
                      type="number" min={1} max={100}
                      defaultValue={s.deposit_percent || 50}
                      onBlur={(e) => updateServiceMode(s, 'deposit', Math.min(100, Math.max(1, Number(e.target.value) || 50)))}
                      className="w-16 text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg px-2 py-1.5"
                      aria-label={`Porcentaje de abono para ${s.name}`}
                    />
                    <span className="text-micro text-[#e2e8f0]/70">%</span>
                  </div>
                )}
              </div>
            </div>
          ))}
          {services.length === 0 && <p className="text-xs text-[#e2e8f0]/70 py-3">Primero crea servicios.</p>}
        </div>
      </section>

      <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold">Historial de pagos</h3>
          <button onClick={load} className="text-micro text-[#c5a059] hover:underline">Actualizar</button>
        </div>
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-xs text-left">
            <thead className="text-micro uppercase tracking-wider text-[#e2e8f0]/70">
              <tr>
                <th className="py-2 pr-3">Fecha</th>
                <th className="py-2 pr-3">Cliente</th>
                <th className="py-2 pr-3">Servicio / cita</th>
                <th className="py-2 pr-3 text-right">Monto</th>
                <th className="py-2 pr-3">Estado</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2d333b]">
              {payments.map((p) => (
                <tr key={p.id} className="text-[#e2e8f0]/85">
                  <td className="py-2 pr-3 font-mono whitespace-nowrap">{new Date(p.created_at).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' })}</td>
                  <td className="py-2 pr-3">{p.appointment?.client?.full_name || '—'}</td>
                  <td className="py-2 pr-3">
                    {p.appointment?.service?.name || '—'}
                    {p.appointment && <span className="block text-micro text-[#e2e8f0]/70 font-mono">{p.appointment.appointment_date} {String(p.appointment.start_time).slice(0, 5)}</span>}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono">
                    {money(p.amount_cents / 100)}
                    <span className="block text-micro text-[#e2e8f0]/70">{p.kind === 'deposit' ? 'abono' : p.kind === 'balance' ? 'saldo' : 'total'}{p.environment !== 'live' ? ` · ${p.environment === 'mock' ? 'simulado' : 'prueba'}` : ''}</span>
                  </td>
                  <td className="py-2 pr-3">
                    <span className={`px-2 py-0.5 rounded-full border text-micro font-bold ${PAYMENT_STATUS[p.status].cls}`}>{PAYMENT_STATUS[p.status].label}</span>
                    {p.notes && <span className="block text-micro text-amber-300 mt-1 max-w-[200px]">{p.notes}</span>}
                  </td>
                  <td className="py-2 text-right">
                    {p.status === 'approved' && (
                      <button
                        onClick={() => setRefundTarget(p)}
                        disabled={refundingId === p.id}
                        className="inline-flex items-center gap-1 text-micro text-red-300 hover:text-red-200"
                      >
                        <RotateCcw className="w-3 h-3" /> {refundingId === p.id ? '…' : 'Reembolsar'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {payments.length === 0 && (
                <tr><td colSpan={6} className="py-4 text-[#e2e8f0]/70">Aún no hay pagos registrados.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
