import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, CalendarClock, CheckCircle2, Download, FileText, KeyRound, Landmark, Loader2, Receipt,
  RefreshCw, Save, Send, ShieldCheck, X,
} from 'lucide-react';
import { db } from '../lib/db';
import { money } from '../lib/format';
import { downloadRide, downloadText } from '../lib/ride';
import { validarIdentificacion } from '../../server/lib/sri/identificacion';
import type { Appointment, Business, BuyerData, ElectronicInvoice, SriIdType, TaxDeclaration, TaxSettings } from '../types';

interface BillingPanelProps {
  business: Business;
  appointments: Appointment[];
  onChanged: () => void;
}

type SubTab = 'invoices' | 'declarations' | 'settings';

const inputClass =
  'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none disabled:opacity-50';

const STATUS: Record<ElectronicInvoice['status'], { label: string; cls: string }> = {
  pending: { label: 'Pendiente', cls: 'text-[#e2e8f0]/60 border-[#2d333b]' },
  signed: { label: 'Firmada', cls: 'text-amber-300 border-amber-500/30 bg-amber-500/10' },
  received: { label: 'Recibida SRI', cls: 'text-sky-300 border-sky-500/30 bg-sky-500/10' },
  authorized: { label: 'Autorizada', cls: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
  rejected: { label: 'Rechazada', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
  error: { label: 'Error', cls: 'text-red-300 border-red-500/30 bg-red-500/10' },
};

const ID_LABELS: Record<SriIdType, string> = { '05': 'Cédula', '04': 'RUC', '06': 'Pasaporte', '07': 'Consumidor final' };

function Label({ children }: { children: React.ReactNode }) {
  return <label className="block text-[10px] font-bold uppercase text-[#e2e8f0]/60 mb-1">{children}</label>;
}

// ---------------------------------------------------------------------------
// Modal de emisión con datos del comprador
// ---------------------------------------------------------------------------
function IssueModal({ appointment, onClose, onDone }: { appointment: Appointment; onClose: () => void; onDone: (msg: string) => void }) {
  const billing = appointment.client_billing;
  const [buyer, setBuyer] = useState<BuyerData>({
    id_type: (billing?.tax_id_type as SriIdType) || '07',
    id: billing?.tax_id || (billing?.tax_id_type ? '' : '9999999999999'),
    name: billing?.billing_name || (billing?.tax_id ? appointment.client_name || '' : 'CONSUMIDOR FINAL'),
    email: appointment.client_email || '',
    address: billing?.billing_address || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = Number(appointment.price_at_booking || 0);

  const setType = (id_type: SriIdType) =>
    setBuyer((b) =>
      id_type === '07'
        ? { ...b, id_type, id: '9999999999999', name: 'CONSUMIDOR FINAL' }
        : { ...b, id_type, id: b.id_type === '07' ? '' : b.id, name: b.id_type === '07' ? appointment.client_name || '' : b.name },
    );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const idError = validarIdentificacion(buyer.id_type, buyer.id.trim());
    if (idError) return setError(idError);
    if (buyer.id_type === '07' && total > 50) return setError('Para montos mayores a $50 el SRI exige cédula o RUC del comprador.');
    try {
      setSaving(true);
      setError(null);
      const result = await db.issueInvoice(appointment.id, { ...buyer, id: buyer.id.trim() });
      onDone(`Factura ${result.numero}: ${result.message || result.status}`);
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <form onSubmit={submit} className="bg-[#16191f] border border-[#2d333b] rounded-2xl w-full max-w-lg p-5 space-y-4 text-[#e2e8f0]">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="font-display italic font-bold text-lg text-[#c5a059]">Emitir factura electrónica</h3>
            <p className="text-[11px] text-[#e2e8f0]/60">
              {appointment.service_name} · {appointment.appointment_date} {appointment.start_time} · <strong>{money(total)}</strong>
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-[#e2e8f0]/50 hover:text-[#e2e8f0]" aria-label="Cerrar"><X className="w-5 h-5" /></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label>Tipo de identificación</Label>
            <select value={buyer.id_type} onChange={(e) => setType(e.target.value as SriIdType)} className={inputClass}>
              {(Object.keys(ID_LABELS) as SriIdType[]).map((t) => <option key={t} value={t}>{ID_LABELS[t]}</option>)}
            </select>
          </div>
          <div>
            <Label>Número</Label>
            <input value={buyer.id} onChange={(e) => setBuyer({ ...buyer, id: e.target.value })} disabled={buyer.id_type === '07'} className={inputClass} inputMode="numeric" required />
          </div>
          <div className="col-span-2">
            <Label>Razón social / Nombres</Label>
            <input value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} disabled={buyer.id_type === '07'} className={inputClass} required />
          </div>
          <div>
            <Label>Correo (recibe la factura)</Label>
            <input type="email" value={buyer.email || ''} onChange={(e) => setBuyer({ ...buyer, email: e.target.value })} className={inputClass} />
          </div>
          <div>
            <Label>Dirección</Label>
            <input value={buyer.address || ''} onChange={(e) => setBuyer({ ...buyer, address: e.target.value })} className={inputClass} />
          </div>
        </div>
        {error && <p className="text-xs text-red-300 bg-red-950/30 border border-red-900/50 rounded-lg p-2.5" role="alert">{error}</p>}
        <button type="submit" disabled={saving} className="w-full bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider py-3 rounded-lg flex items-center justify-center gap-2">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {saving ? 'Firmando y enviando al SRI…' : 'Firmar y enviar al SRI'}
        </button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Panel principal
// ---------------------------------------------------------------------------
export default function BillingPanel({ business, appointments, onChanged }: BillingPanelProps) {
  const [tab, setTab] = useState<SubTab>('invoices');
  const [settings, setSettings] = useState<TaxSettings | null>(null);
  const [invoices, setInvoices] = useState<ElectronicInvoice[]>([]);
  const [declarations, setDeclarations] = useState<TaxDeclaration[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [issuing, setIssuing] = useState<Appointment | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [certFile, setCertFile] = useState<{ name: string; base64: string } | null>(null);
  const [certPassword, setCertPassword] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const notify = (type: 'ok' | 'error', text: string) => setMessage({ type, text });

  const loadAll = async () => {
    try {
      setLoading(true);
      const [s, inv] = await Promise.all([db.getTaxSettings(business.id), db.getInvoices(business.id)]);
      setSettings(s);
      setInvoices(inv);
    } catch (err: any) {
      notify('error', err.message);
    } finally {
      setLoading(false);
    }
  };

  const loadDeclarations = async () => {
    try {
      setSyncing(true);
      setDeclarations(await db.syncDeclarations(business.id));
    } catch (err: any) {
      notify('error', err.message);
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [business.id]);

  useEffect(() => {
    if (tab === 'declarations' && settings?.ruc) loadDeclarations();
  }, [tab, settings?.ruc]);

  // Citas atendidas o confirmadas sin factura vigente
  const pendingAppointments = useMemo(() => {
    const invoiced = new Set(
      invoices.filter((i) => ['pending', 'signed', 'received', 'authorized'].includes(i.status)).map((i) => i.appointment_id),
    );
    return appointments
      .filter((a) => a.status === 'attended' && !invoiced.has(a.id) && Number(a.price_at_booking || 0) > 0)
      .slice(0, 50);
  }, [appointments, invoices]);

  const refreshInvoice = async (invoice: ElectronicInvoice) => {
    try {
      setBusyId(invoice.id);
      const r = await db.refreshInvoice(invoice.id);
      notify('ok', `Factura ${invoice.numero}: ${r.message || r.status}`);
      await loadAll();
    } catch (err: any) {
      notify('error', err.message);
    } finally {
      setBusyId(null);
    }
  };

  const downloadXml = async (invoice: ElectronicInvoice) => {
    const data = await db.getInvoiceXml(invoice.id);
    if (data?.xml) downloadText(`factura-${data.numero}.xml`, data.xml);
  };

  const onCertSelected = (file?: File) => {
    if (!file) return;
    if (!/\.(p12|pfx)$/i.test(file.name)) return notify('error', 'Selecciona el archivo de firma electrónica (.p12)');
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      setCertFile({ name: file.name, base64: result.split(',')[1] || '' });
    };
    reader.readAsDataURL(file);
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      setSaving(true);
      setMessage(null);
      const saved = await db.saveTaxSettings(business.id, {
        ...settings,
        ...(certFile ? { certificate_base64: certFile.base64, certificate_password: certPassword } : {}),
      });
      setSettings(saved);
      setCertFile(null);
      setCertPassword('');
      notify('ok', 'Configuración tributaria guardada.');
    } catch (err: any) {
      notify('error', err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleDeclared = async (d: TaxDeclaration) => {
    try {
      await db.markDeclaration(d.id, d.status !== 'declared');
      await loadDeclarations();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const exportDeclaration = (d: TaxDeclaration) => {
    const s = d.summary;
    if (!s) return;
    const rows = [
      ['Periodo', s.label || d.period_key],
      ['Vence', d.due_date],
      ['RUC', settings?.ruc || ''],
      [],
      ['Casillero', 'Descripción', 'Valor'],
      ...(s.casilleros || []).map((c) => [c.casillero, c.descripcion, c.valor.toFixed(2)]),
      [],
      ['Facturas autorizadas', String(s.invoices)],
      ['Total facturado', Number(s.total).toFixed(2)],
    ];
    downloadText(`declaracion-104-${d.period_key}.csv`, '﻿' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
  };

  if (loading && !settings) {
    return <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-[#c5a059] animate-spin" /></div>;
  }

  const ready = Boolean(settings?.enabled && settings?.has_certificate);
  const certExpiresSoon = settings?.cert_valid_to && new Date(settings.cert_valid_to).getTime() - Date.now() < 30 * 86400000;

  return (
    <div className="space-y-5 text-[#e2e8f0]" id="billing-panel">
      {/* Encabezado */}
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h3 className="font-display italic font-bold text-base text-[#c5a059] flex items-center gap-2"><Landmark className="w-4 h-4" /> Facturación electrónica SRI</h3>
          <p className="text-xs text-[#e2e8f0]/60 mt-0.5">
            Facturas firmadas y autorizadas por el SRI, y tu declaración de IVA calculada automáticamente.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <span className={`text-[10px] font-bold px-2.5 py-1 rounded-full border ${ready ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' : 'text-amber-300 border-amber-500/30 bg-amber-500/10'}`}>
            {ready ? (settings?.ambiente === '2' ? 'Activa · PRODUCCIÓN' : 'Activa · PRUEBAS') : 'Sin configurar'}
          </span>
          <div className="flex rounded-lg border border-[#2d333b] overflow-hidden" role="tablist">
            {([
              ['invoices', 'Facturas', Receipt],
              ['declarations', 'Declaraciones', CalendarClock],
              ['settings', 'Configuración', ShieldCheck],
            ] as [SubTab, string, typeof Receipt][]).map(([key, label, Icon]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 ${tab === key ? 'bg-[#c5a059] text-[#0f1115]' : 'bg-[#0f1115] text-[#e2e8f0]/70 hover:text-[#c5a059]'}`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {message && (
        <p className={`text-xs rounded-xl p-3 border ${message.type === 'ok' ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-300' : 'bg-red-950/30 border-red-900/50 text-red-300'}`} role="status">
          {message.text}
        </p>
      )}

      {/* ------------------------------------------------------------- FACTURAS */}
      {tab === 'invoices' && (
        <>
          {!ready && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 text-xs text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Para emitir facturas completa la <button onClick={() => setTab('settings')} className="underline font-semibold">configuración tributaria</button>:
                RUC, razón social, dirección y tu firma electrónica (.p12).
              </span>
            </div>
          )}

          <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5">
            <h4 className="text-sm font-bold">Citas atendidas sin factura ({pendingAppointments.length})</h4>
            <p className="text-[11px] text-[#e2e8f0]/50 mt-0.5">
              {settings?.auto_invoice
                ? 'La facturación automática está activa: al marcar una cita como atendida se factura sola.'
                : 'Puedes activar la facturación automática en Configuración.'}
            </p>
            <ul className="mt-3 divide-y divide-[#2d333b]">
              {pendingAppointments.map((a) => (
                <li key={a.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="min-w-0">
                    <strong className="block truncate">{a.client_name}</strong>
                    <span className="text-[#e2e8f0]/50">{a.service_name} · {a.appointment_date} {a.start_time} · {money(a.price_at_booking)}</span>
                  </span>
                  <button
                    onClick={() => setIssuing(a)}
                    disabled={!ready}
                    className="shrink-0 bg-[#c5a059]/10 border border-[#c5a059]/40 text-[#c5a059] hover:bg-[#c5a059] hover:text-[#0f1115] disabled:opacity-40 font-bold text-[11px] rounded-lg px-3 py-1.5 flex items-center gap-1"
                  >
                    <Receipt className="w-3 h-3" /> Facturar
                  </button>
                </li>
              ))}
              {pendingAppointments.length === 0 && <li className="py-2 text-xs text-[#e2e8f0]/40">No hay citas atendidas pendientes de facturar.</li>}
            </ul>
          </section>

          <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold">Facturas emitidas</h4>
              <button onClick={loadAll} className="p-1.5 rounded-lg border border-[#2d333b] text-[#e2e8f0]/70 hover:text-[#c5a059]" title="Actualizar">
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-xs text-left">
                <thead className="text-[10px] uppercase tracking-wider text-[#e2e8f0]/50">
                  <tr>
                    <th className="py-2 pr-3">Número</th>
                    <th className="py-2 pr-3">Fecha</th>
                    <th className="py-2 pr-3">Comprador</th>
                    <th className="py-2 pr-3 text-right">Total</th>
                    <th className="py-2 pr-3">Estado</th>
                    <th className="py-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2d333b]">
                  {invoices.map((inv) => (
                    <React.Fragment key={inv.id}>
                      <tr className="text-[#e2e8f0]/85">
                        <td className="py-2 pr-3 font-mono whitespace-nowrap">
                          {inv.numero}
                          {inv.ambiente === '1' && <span className="ml-1 text-[9px] text-amber-300">PRUEBAS</span>}
                        </td>
                        <td className="py-2 pr-3 font-mono">{inv.fecha_emision}</td>
                        <td className="py-2 pr-3">
                          {inv.buyer_name}
                          <span className="block text-[10px] text-[#e2e8f0]/40 font-mono">{inv.buyer_id}</span>
                        </td>
                        <td className="py-2 pr-3 text-right font-mono">{money(inv.total)}</td>
                        <td className="py-2 pr-3">
                          <button onClick={() => setExpanded(expanded === inv.id ? null : inv.id)} className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${STATUS[inv.status].cls}`}>
                            {STATUS[inv.status].label}
                          </button>
                        </td>
                        <td className="py-2 text-right whitespace-nowrap space-x-2">
                          {['signed', 'received'].includes(inv.status) && (
                            <button onClick={() => refreshInvoice(inv)} disabled={busyId === inv.id} className="text-sky-300 hover:underline text-[11px]">
                              {busyId === inv.id ? 'Consultando…' : 'Consultar SRI'}
                            </button>
                          )}
                          {inv.status === 'authorized' && settings && (
                            <button onClick={() => downloadRide(inv, settings, business.name)} className="text-[#c5a059] hover:underline text-[11px] inline-flex items-center gap-0.5">
                              <FileText className="w-3 h-3" /> PDF
                            </button>
                          )}
                          <button onClick={() => downloadXml(inv)} className="text-[#e2e8f0]/70 hover:underline text-[11px] inline-flex items-center gap-0.5">
                            <Download className="w-3 h-3" /> XML
                          </button>
                        </td>
                      </tr>
                      {expanded === inv.id && (
                        <tr>
                          <td colSpan={6} className="pb-3">
                            <div className="bg-[#0f1115] border border-[#2d333b] rounded-lg p-3 text-[11px] space-y-1">
                              <p className="font-mono break-all text-[#e2e8f0]/60">Clave de acceso: {inv.clave_acceso}</p>
                              {inv.authorization_number && <p className="text-emerald-300">Autorización: {inv.authorization_number}</p>}
                              {(inv.sri_messages || []).map((m, i) => (
                                <p key={i} className={m.tipo === 'ERROR' ? 'text-red-300' : 'text-[#e2e8f0]/60'}>
                                  {[m.identificador, m.mensaje, m.informacionAdicional].filter(Boolean).join(' · ')}
                                </p>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                  {invoices.length === 0 && <tr><td colSpan={6} className="py-4 text-[#e2e8f0]/40">Aún no hay facturas.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* ------------------------------------------------------------- DECLARACIONES */}
      {tab === 'declarations' && (
        <section className="space-y-4">
          <div className="bg-sky-500/10 border border-sky-500/30 rounded-xl p-4 text-xs text-sky-100 leading-relaxed">
            Calculamos tu declaración de IVA (formulario 104) con tus <strong>facturas autorizadas</strong> y te avisamos por correo
            {settings?.reminder_days ? ` ${settings.reminder_days} días` : ''} antes del vencimiento. El SRI no permite que sistemas externos
            presenten la declaración: ingresa a <strong>SRI en línea</strong> y registra estos valores (o compártelos con tu contador).
          </div>

          {!settings?.ruc ? (
            <p className="text-xs text-[#e2e8f0]/50">Configura tu RUC para calcular las declaraciones.</p>
          ) : settings.declaration_frequency === 'ninguna' ? (
            <p className="text-xs text-[#e2e8f0]/60 bg-[#1c2128] border border-[#2d333b] rounded-xl p-4">
              Como <strong>negocio popular RIMPE</strong> no declaras IVA; tu impuesto a la renta es una cuota fija anual.
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <p className="text-xs text-[#e2e8f0]/60">
                  Frecuencia: <strong className="capitalize">{settings.declaration_frequency}</strong> · Vencimiento según el 9.º dígito del RUC ({settings.ruc[8]})
                </p>
                <button onClick={loadDeclarations} className="flex items-center gap-1.5 text-xs border border-[#2d333b] rounded-lg px-3 py-1.5 hover:text-[#c5a059]">
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Recalcular
                </button>
              </div>
              {syncing && declarations.length === 0 && <Loader2 className="w-6 h-6 text-[#c5a059] animate-spin" />}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {declarations.map((d) => {
                  const s = d.summary;
                  const today = new Date().toISOString().slice(0, 10);
                  const open = d.period_to >= today;
                  const overdue = d.status === 'pending' && !open && d.due_date < today;
                  return (
                    <article key={d.id} className={`bg-[#1c2128] border rounded-xl p-4 space-y-3 ${overdue ? 'border-red-500/50' : 'border-[#2d333b]'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold capitalize">{s?.label || d.period_key}</h4>
                          <p className="text-[11px] text-[#e2e8f0]/50">
                            {open ? 'Periodo en curso' : `Vence el ${d.due_date}`}
                          </p>
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                          d.status === 'declared' ? 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10'
                            : overdue ? 'text-red-300 border-red-500/30 bg-red-500/10'
                            : open ? 'text-[#e2e8f0]/60 border-[#2d333b]'
                            : 'text-amber-300 border-amber-500/30 bg-amber-500/10'
                        }`}>
                          {d.status === 'declared' ? 'Declarada' : overdue ? 'Vencida' : open ? 'En curso' : 'Por declarar'}
                        </span>
                      </div>
                      <table className="w-full text-[11px]">
                        <tbody className="divide-y divide-[#2d333b]">
                          {(s?.casilleros || []).filter((c) => ['401', '403', '421'].includes(c.casillero)).map((c) => (
                            <tr key={c.casillero}>
                              <td className="py-1 pr-2 font-mono text-[#c5a059]">{c.casillero}</td>
                              <td className="py-1 pr-2 text-[#e2e8f0]/70">{c.descripcion}</td>
                              <td className="py-1 text-right font-mono">{money(c.valor)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <p className="text-[11px] text-[#e2e8f0]/50">
                        {s?.invoices ?? 0} facturas autorizadas · {money(s?.total)} facturado
                      </p>
                      {Number(s?.attended_without_invoice || 0) > 0 && (
                        <p className="text-[11px] text-amber-300 flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> {s?.attended_without_invoice} citas atendidas sin factura ({money(s?.attended_without_invoice_amount)})
                        </p>
                      )}
                      {Number(s?.not_authorized || 0) > 0 && (
                        <p className="text-[11px] text-amber-300">{s?.not_authorized} facturas sin autorizar no se incluyen.</p>
                      )}
                      <div className="flex items-center gap-2 pt-1">
                        <button onClick={() => exportDeclaration(d)} className="text-[11px] border border-[#2d333b] rounded-lg px-2.5 py-1.5 hover:text-[#c5a059] flex items-center gap-1">
                          <Download className="w-3 h-3" /> CSV
                        </button>
                        {!open && (
                          <button onClick={() => toggleDeclared(d)} className={`text-[11px] rounded-lg px-2.5 py-1.5 flex items-center gap-1 ${d.status === 'declared' ? 'border border-[#2d333b] text-[#e2e8f0]/60' : 'bg-[#c5a059] text-[#0f1115] font-bold'}`}>
                            <CheckCircle2 className="w-3 h-3" /> {d.status === 'declared' ? 'Marcar como pendiente' : 'Ya la presenté'}
                          </button>
                        )}
                        <a href="https://srienlinea.sri.gob.ec" target="_blank" rel="noreferrer" className="ml-auto text-[11px] text-[#c5a059] hover:underline">SRI en línea ↗</a>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* ------------------------------------------------------------- CONFIGURACIÓN */}
      {tab === 'settings' && settings && (
        <form onSubmit={saveSettings} className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h4 className="text-sm font-bold">Datos del emisor</h4>
              <p className="text-[11px] text-[#e2e8f0]/50">Tal como constan en tu RUC.</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer">
              <input type="checkbox" checked={settings.enabled} onChange={(e) => setSettings({ ...settings, enabled: e.target.checked })} className="accent-[#c5a059] w-4 h-4" />
              Facturación activa
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div><Label>RUC</Label><input value={settings.ruc} onChange={(e) => setSettings({ ...settings, ruc: e.target.value.replace(/\D/g, '').slice(0, 13) })} className={inputClass} inputMode="numeric" placeholder="1790000000001" /></div>
            <div className="md:col-span-2"><Label>Razón social</Label><input value={settings.razon_social} onChange={(e) => setSettings({ ...settings, razon_social: e.target.value })} className={inputClass} /></div>
            <div><Label>Nombre comercial</Label><input value={settings.nombre_comercial} onChange={(e) => setSettings({ ...settings, nombre_comercial: e.target.value })} className={inputClass} /></div>
            <div className="md:col-span-2"><Label>Dirección matriz</Label><input value={settings.dir_matriz} onChange={(e) => setSettings({ ...settings, dir_matriz: e.target.value })} className={inputClass} /></div>
            <div className="md:col-span-3"><Label>Dirección del establecimiento (si es distinta)</Label><input value={settings.dir_establecimiento} onChange={(e) => setSettings({ ...settings, dir_establecimiento: e.target.value })} className={inputClass} /></div>
            <div><Label>Régimen</Label>
              <select value={settings.regimen} onChange={(e) => setSettings({ ...settings, regimen: e.target.value as TaxSettings['regimen'] })} className={inputClass}>
                <option value="general">Régimen general (IVA mensual)</option>
                <option value="rimpe_emprendedor">RIMPE emprendedor (IVA semestral)</option>
                <option value="rimpe_negocio_popular">RIMPE negocio popular</option>
              </select>
            </div>
            <div><Label>Tarifa de IVA</Label>
              <select value={settings.iva_rate} onChange={(e) => setSettings({ ...settings, iva_rate: Number(e.target.value) })} className={inputClass}>
                {[15, 0, 5, 8, 12, 13, 14].map((r) => <option key={r} value={r}>{r}%</option>)}
              </select>
            </div>
            <div className="flex flex-col justify-end gap-1.5 text-[11px] text-[#e2e8f0]/80">
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.prices_include_tax} onChange={(e) => setSettings({ ...settings, prices_include_tax: e.target.checked })} className="accent-[#c5a059]" /> Mis precios incluyen IVA</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={settings.obligado_contabilidad} onChange={(e) => setSettings({ ...settings, obligado_contabilidad: e.target.checked })} className="accent-[#c5a059]" /> Obligado a llevar contabilidad</label>
            </div>
          </div>

          <div className="border-t border-[#2d333b] pt-4 grid grid-cols-2 md:grid-cols-4 gap-3">
            <div><Label>Establecimiento</Label><input value={settings.estab} maxLength={3} onChange={(e) => setSettings({ ...settings, estab: e.target.value.replace(/\D/g, '') })} className={inputClass} /></div>
            <div><Label>Punto de emisión</Label><input value={settings.pto_emi} maxLength={3} onChange={(e) => setSettings({ ...settings, pto_emi: e.target.value.replace(/\D/g, '') })} className={inputClass} /></div>
            <div><Label>Próximo secuencial</Label><input type="number" min={1} value={settings.next_secuencial} onChange={(e) => setSettings({ ...settings, next_secuencial: Number(e.target.value) })} className={inputClass} /></div>
            <div><Label>Ambiente SRI</Label>
              <select value={settings.ambiente} onChange={(e) => setSettings({ ...settings, ambiente: e.target.value as '1' | '2' })} className={inputClass}>
                <option value="1">Pruebas</option>
                <option value="2">Producción</option>
              </select>
            </div>
            <div><Label>Contribuyente especial N.º</Label><input value={settings.contribuyente_especial} onChange={(e) => setSettings({ ...settings, contribuyente_especial: e.target.value })} className={inputClass} placeholder="Opcional" /></div>
            <div><Label>Agente de retención N.º</Label><input value={settings.agente_retencion} onChange={(e) => setSettings({ ...settings, agente_retencion: e.target.value })} className={inputClass} placeholder="Opcional" /></div>
            <div><Label>Recordatorio (días antes)</Label><input type="number" min={0} max={30} value={settings.reminder_days} onChange={(e) => setSettings({ ...settings, reminder_days: Number(e.target.value) })} className={inputClass} /></div>
            <label className="flex items-end gap-2 text-[11px] text-[#e2e8f0]/80 pb-2">
              <input type="checkbox" checked={settings.auto_invoice} onChange={(e) => setSettings({ ...settings, auto_invoice: e.target.checked })} className="accent-[#c5a059] w-4 h-4" />
              Facturar automáticamente al marcar la cita como atendida
            </label>
          </div>

          <div className="border-t border-[#2d333b] pt-4 space-y-3">
            <h4 className="text-sm font-bold flex items-center gap-2"><KeyRound className="w-4 h-4 text-[#c5a059]" /> Firma electrónica (.p12)</h4>
            {settings.has_certificate ? (
              <p className={`text-[11px] ${certExpiresSoon ? 'text-amber-300' : 'text-emerald-300'}`}>
                Firma cargada: {settings.cert_subject} · vence el {settings.cert_valid_to ? new Date(settings.cert_valid_to).toLocaleDateString('es-EC') : '—'}
                {certExpiresSoon && ' (¡renuévala pronto!)'}
              </p>
            ) : (
              <p className="text-[11px] text-[#e2e8f0]/50">Aún no has cargado tu firma. La obtienes en el Banco Central, Security Data, ANF u otra entidad autorizada.</p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <Label>{settings.has_certificate ? 'Reemplazar archivo .p12' : 'Archivo .p12'}</Label>
                <input type="file" accept=".p12,.pfx" onChange={(e) => onCertSelected(e.target.files?.[0])} className="block w-full text-xs text-[#e2e8f0]/70 file:mr-3 file:rounded-lg file:border-0 file:bg-[#c5a059]/15 file:text-[#c5a059] file:px-3 file:py-2" />
                {certFile && <p className="text-[10px] text-[#e2e8f0]/50 mt-1">{certFile.name}</p>}
              </div>
              <div>
                <Label>Contraseña de la firma</Label>
                <input type="password" value={certPassword} onChange={(e) => setCertPassword(e.target.value)} disabled={!certFile} className={inputClass} autoComplete="off" />
              </div>
            </div>
            <p className="text-[10px] text-[#e2e8f0]/40">
              La firma y su contraseña se cifran en el servidor (AES-256) y nunca vuelven al navegador.
              {!settings.encryption_configured && <span className="text-amber-300"> ⚠️ Falta PAYMENT_SECRETS_KEY en el servidor.</span>}
            </p>
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={saving} className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5">
              <Save className="w-3.5 h-3.5" /> {saving ? 'Guardando…' : 'Guardar configuración'}
            </button>
          </div>
        </form>
      )}

      {issuing && (
        <IssueModal
          appointment={issuing}
          onClose={() => setIssuing(null)}
          onDone={async (text) => {
            setIssuing(null);
            notify('ok', text);
            await loadAll();
            onChanged();
          }}
        />
      )}
    </div>
  );
}
