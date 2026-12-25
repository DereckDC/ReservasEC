import React, { useState, useEffect } from 'react';
import { Calendar, X, ArrowLeft, RefreshCw, Download, CreditCard, AlertCircle, Receipt } from 'lucide-react';
import { db } from '../lib/db';
import { Appointment, Profile, SriIdType } from '../types';
import { validarIdentificacion } from '../../server/lib/sri/identificacion';
import { downloadTicket } from '../lib/ticket';
import { balanceDue, money, NO_REFUND_NOTICE, PAYMENT_STATUS_LABELS, STATUS_STYLES, statusLabel, withTax } from '../lib/format';
import ConfirmDialog from './ConfirmDialog';

/** Datos con los que el negocio emitirá la factura electrónica (si no hay, se factura a consumidor final). */
function BillingDataForm({ currentUser }: { currentUser: Profile }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    tax_id_type: (currentUser.tax_id_type || '05') as SriIdType,
    tax_id: currentUser.tax_id || '',
    billing_name: currentUser.billing_name || currentUser.full_name || '',
    billing_address: currentUser.billing_address || '',
  });
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const hasData = Boolean(currentUser.tax_id);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = validarIdentificacion(form.tax_id_type, form.tax_id.trim());
    if (err) return setStatus({ ok: false, text: err });
    try {
      await db.updateMyBillingData(currentUser.id, {
        tax_id_type: form.tax_id_type,
        tax_id: form.tax_id.trim(),
        billing_name: form.billing_name.trim() || null,
        billing_address: form.billing_address.trim() || null,
      });
      Object.assign(currentUser, form);
      setStatus({ ok: true, text: 'Datos de facturación guardados.' });
    } catch (e: any) {
      setStatus({ ok: false, text: e.message });
    }
  };

  const inputClass = 'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

  return (
    <div className="bg-[#1c2128] border border-[#2d333b] rounded-2xl">
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between gap-3 p-4 text-left" aria-expanded={open}>
        <span className="flex items-center gap-2 text-xs font-bold text-[#e2e8f0]">
          <Receipt className="w-4 h-4 text-[#c5a059]" /> Datos para tu factura electrónica
        </span>
        <span className="text-micro text-[#e2e8f0]/70">{hasData ? `${currentUser.tax_id}` : 'Consumidor final'} · {open ? 'Cerrar' : 'Editar'}</span>
      </button>
      {open && (
        <form onSubmit={save} className="px-4 pb-4 grid grid-cols-1 sm:grid-cols-4 gap-2">
          <select value={form.tax_id_type} onChange={(e) => setForm({ ...form, tax_id_type: e.target.value as SriIdType })} className={inputClass} aria-label="Tipo de identificación">
            <option value="05">Cédula</option>
            <option value="04">RUC</option>
            <option value="06">Pasaporte</option>
          </select>
          <input value={form.tax_id} onChange={(e) => setForm({ ...form, tax_id: e.target.value })} placeholder="Número" className={inputClass} required />
          <input value={form.billing_name} onChange={(e) => setForm({ ...form, billing_name: e.target.value })} placeholder="Nombre o razón social" className={`${inputClass} sm:col-span-2`} required />
          <input value={form.billing_address} onChange={(e) => setForm({ ...form, billing_address: e.target.value })} placeholder="Dirección (opcional)" className={`${inputClass} sm:col-span-3`} />
          <button type="submit" className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs rounded-lg py-2.5">Guardar</button>
          {status && <p className={`sm:col-span-4 text-micro ${status.ok ? 'text-emerald-300' : 'text-red-300'}`}>{status.text}</p>}
        </form>
      )}
    </div>
  );
}

interface ClientAppointmentsProps {
  currentUser: Profile;
  onNavigateBack: () => void;
}

export default function ClientAppointments({ currentUser, onNavigateBack }: ClientAppointmentsProps) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Appointment | null>(null);

  const loadAppointments = async () => {
    try {
      setLoading(true);
      setError(null);
      // Firma: getAppointments(businessId, clientId, professionalId)
      const data = await db.getAppointments(undefined, currentUser.id);
      setAppointments(data.filter((apt) => apt.client_id === currentUser.id));
    } catch (err) {
      console.error('Error al cargar reservas:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAppointments();
  }, [currentUser.id]);

  const handleCancelBooking = async (apt: Appointment, reason: string) => {
    try {
      setBusyId(apt.id);
      setError(null);
      await db.cancelAppointment(apt.id, reason);
      setCancelTarget(null);
      await loadAppointments();
    } catch (err: any) {
      setCancelTarget(null);
      setError(err.message || 'No se pudo cancelar la reserva.');
    } finally {
      setBusyId(null);
    }
  };

  const handlePay = async (apt: Appointment) => {
    try {
      setBusyId(apt.id);
      setError(null);
      const { redirectUrl } = await db.preparePayment(apt.id);
      window.location.href = redirectUrl;
    } catch (err: any) {
      setError(err.message || 'No se pudo iniciar el pago.');
      setBusyId(null);
      loadAppointments();
    }
  };

  if (loading && appointments.length === 0) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <span className="font-mono text-xs text-[#e2e8f0]/70">Cargando tus reservas...</span>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6 animate-in fade-in duration-200 text-[#e2e8f0]" id="client-appointments-view">
      <div className="flex justify-start">
        <button
          onClick={onNavigateBack}
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#c5a059]/10 border border-[#c5a059]/40 hover:bg-[#c5a059] hover:text-[#0f1115] text-[#c5a059] hover:border-[#c5a059] text-xs font-bold rounded-xl transition-all shadow-md cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Volver al Catálogo</span>
        </button>
      </div>

      <div className="bg-[#1c2128] border border-[#2d333b] p-6 rounded-2xl shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="font-display italic font-bold text-2xl text-[#c5a059] tracking-tight">Mis Reservas</h1>
          <p className="text-[#e2e8f0]/70 text-xs leading-relaxed">Tus citas, pagos y comprobantes en un solo lugar.</p>
        </div>
        <button
          onClick={loadAppointments}
          className="w-full md:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider rounded-xl transition-all shadow-md cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Actualizar</span>
        </button>
      </div>

      <BillingDataForm currentUser={currentUser} />

      <ConfirmDialog
        open={Boolean(cancelTarget)}
        title="¿Cancelar esta reserva?"
        tone="danger"
        confirmLabel="Sí, cancelar reserva"
        cancelLabel="No, mantenerla"
        inputLabel="Motivo (opcional)"
        inputPlaceholder="Ej. no podré asistir"
        busy={Boolean(cancelTarget && busyId === cancelTarget.id)}
        onCancel={() => setCancelTarget(null)}
        onConfirm={(reason) => cancelTarget && handleCancelBooking(cancelTarget, reason)}
      >
        {cancelTarget && (
          <>
            <p>
              {cancelTarget.service_name} · {cancelTarget.appointment_date} a las {cancelTarget.start_time}
            </p>
            {Number(cancelTarget.amount_paid || 0) > 0 ? (
              <p className="text-amber-300 font-semibold">
                Ya pagaste {money(cancelTarget.amount_paid)}. {NO_REFUND_NOTICE} Si estás dentro del plazo, pide el reembolso al negocio después de cancelar.
              </p>
            ) : cancelTarget.status === 'awaiting_payment' ? (
              <p>Aún no has pagado: el horario se liberará para otros clientes.</p>
            ) : null}
            <p className="text-[#e2e8f0]/70">Solo puedes cancelar con la anticipación que fija el negocio; después debes contactarlo.</p>
          </>
        )}
      </ConfirmDialog>

      {error && (
        <div className="bg-red-950/30 border border-red-900/50 text-red-300 text-xs p-3.5 rounded-xl flex items-center gap-2" role="alert">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {appointments.length === 0 ? (
        <div className="bg-[#1c2128] border border-[#2d333b] p-12 text-center rounded-2xl shadow-xl">
          <Calendar className="w-12 h-12 text-[#2d333b] mx-auto mb-3" />
          <span className="text-sm font-semibold text-[#e2e8f0]">No has agendado ninguna cita todavía</span>
          <p className="text-xs text-[#e2e8f0]/70 mt-1">Explora el catálogo para agendar tu primera cita.</p>
          <button
            onClick={onNavigateBack}
            className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg mt-4 shadow-md transition-colors"
          >
            Explorar Catálogo
          </button>
        </div>
      ) : (
        <div className="space-y-4" id="appointments-history-list">
          {appointments.map((apt) => {
            const paymentExpired = apt.payment_expires_at ? new Date(apt.payment_expires_at).getTime() < Date.now() : false;
            const canPay = apt.status === 'awaiting_payment' && !paymentExpired;
            const isCancellable = ['pending', 'reserved', 'awaiting_payment'].includes(apt.status);
            const showPayment = apt.payment_status && apt.payment_status !== 'not_required';
            const balance = ['reserved', 'pending'].includes(apt.status) ? balanceDue(apt) : 0;

            return (
              <div
                key={apt.id}
                className="bg-[#1c2128] border border-[#2d333b] rounded-xl overflow-hidden shadow-xl flex flex-col sm:flex-row justify-between sm:items-center p-5 gap-4"
              >
                <div className="space-y-1.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="bg-[#0f1115] text-[#c5a059] border border-[#2d333b] font-bold text-micro px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                      {apt.business_name}
                      {apt.branch_name && apt.branch_name !== 'Principal' ? ` · ${apt.branch_name}` : ''}
                    </span>
                    <span className={`px-2.5 py-0.5 rounded-full text-micro font-bold border uppercase ${STATUS_STYLES[apt.status] || ''}`}>
                      {apt.status === 'awaiting_payment' && paymentExpired ? 'Pago vencido' : statusLabel(apt.status)}
                    </span>
                    {showPayment && (
                      <span className="px-2.5 py-0.5 rounded-full text-micro font-bold border border-sky-500/30 bg-sky-500/10 text-sky-300 uppercase">
                        {PAYMENT_STATUS_LABELS[apt.payment_status!]}
                      </span>
                    )}
                  </div>

                  <h3 className="font-display italic font-bold text-sm text-[#e2e8f0] leading-tight">{apt.service_name}</h3>

                  <div className="flex flex-wrap items-center gap-y-1 gap-x-4 text-xs text-[#e2e8f0]/70 font-medium">
                    <span className="text-[#e2e8f0]/80">Profesional: <strong className="text-[#c5a059]">{apt.professional_name}</strong></span>
                    <span className="font-mono text-[#c5a059]/90">📅 {apt.appointment_date} a las {apt.start_time}</span>
                    {apt.price_at_booking != null && <span className="font-mono">{money(withTax(apt.price_at_booking, apt))}</span>}
                  </div>

                  {canPay && (
                    <p className="text-micro text-sky-200/80">
                      Paga {money(withTax(apt.amount_due, apt))} antes de las{' '}
                      {new Date(apt.payment_expires_at!).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })} para confirmar tu cita.
                    </p>
                  )}

                  {canPay && (
                    <p className="text-micro text-[#e2e8f0]/70">{NO_REFUND_NOTICE}</p>
                  )}

                  {balance > 0 && (
                    <p className="text-micro text-amber-200/90">
                      Abonaste {money(apt.amount_paid)}. Saldo pendiente: <strong>{money(balance)}</strong> — págalo en el local o en línea aquí.
                    </p>
                  )}

                  {apt.notes && (
                    <p className="text-micro text-[#e2e8f0]/70 bg-[#0f1115] p-2.5 rounded-lg border border-[#2d333b] leading-relaxed break-words">
                      📝 <strong className="text-[#e2e8f0]">Tus notas:</strong> "{apt.notes}"
                    </p>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-2 justify-end items-stretch sm:items-center sm:border-l sm:border-[#2d333b] sm:pl-5 shrink-0">
                  {canPay && (
                    <button
                      onClick={() => handlePay(apt)}
                      disabled={busyId === apt.id}
                      className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] text-xs font-bold px-3.5 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>{busyId === apt.id ? 'Abriendo…' : `Pagar ${money(withTax(apt.amount_due, apt))}`}</span>
                    </button>
                  )}

                  {balance > 0 && (
                    <button
                      onClick={() => handlePay(apt)}
                      disabled={busyId === apt.id}
                      className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] text-xs font-bold px-3.5 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>{busyId === apt.id ? 'Abriendo…' : `Pagar saldo ${money(balance)}`}</span>
                    </button>
                  )}

                  <button
                    onClick={() => downloadTicket(apt)}
                    className="bg-[#c5a059]/10 hover:bg-[#c5a059] hover:text-[#0f1115] text-[#c5a059] border border-[#c5a059]/30 text-xs font-bold px-3 py-2 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                    title="Descargar comprobante de la cita"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Ticket</span>
                  </button>

                  {isCancellable && (
                    <button
                      onClick={() => setCancelTarget(apt)}
                      disabled={busyId === apt.id}
                      className="bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-bold px-3.5 py-2 rounded-lg flex items-center justify-center gap-1 transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                      <span>Cancelar</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
