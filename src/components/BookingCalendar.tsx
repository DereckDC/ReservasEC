import React, { useState, useEffect } from 'react';
import {
  Calendar as CalendarIcon, Clock, Check, AlertCircle, Sparkles, User, FileText, ChevronLeft, ChevronRight, CreditCard, ShieldCheck, Loader2
} from 'lucide-react';
import { db } from '../lib/db';
import Notice from './Notice';
import { money, NO_REFUND_NOTICE, withTax } from '../lib/format';
import { Branch, Business, Service, Professional, ProfessionalSchedule, Appointment, Profile } from '../types';

/** Avance de la reserva, para la barra de pasos de la página del negocio. */
export interface BookingProgress {
  professional: string | null;
  /** Si hay más de un profesional (si no, ese paso no se puede cambiar) */
  canChangeProfessional: boolean;
  date: string | null;
  time: string | null;
  /** Revisando la prefactura antes de confirmar */
  reviewing: boolean;
  done: boolean;
}

export type BookingJumpStep = 'schedule';

interface BookingCalendarProps {
  business: Business;
  /** Sucursal donde se reserva (cada sucursal tiene su horario por profesional) */
  branch: Branch | null;
  /** Horarios de todos los profesionales del negocio */
  schedules: ProfessionalSchedule[];
  service: Service;
  currentUser: Profile | null;
  onSuccess: () => void;
  onRequireAuth: () => void;
  onProgress?: (progress: BookingProgress) => void;
  /** Volver a un paso desde la barra de pasos (nonce cambia en cada clic) */
  jumpTo?: { step: BookingJumpStep; nonce: number } | null;
}

export default function BookingCalendar({
  business,
  branch,
  schedules,
  service,
  currentUser,
  onSuccess,
  onRequireAuth,
  onProgress,
  jumpTo
}: BookingCalendarProps) {
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [selectedProfessional, setSelectedProfessional] = useState<Professional | null>(null);
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [success, setSuccess] = useState<boolean>(false);
  const [bookedAppointment, setBookedAppointment] = useState<Appointment | null>(null);
  const [acceptsOnlinePayments, setAcceptsOnlinePayments] = useState<boolean>(false);
  const [redirectingToPayment, setRedirectingToPayment] = useState<boolean>(false);
  const [reviewing, setReviewing] = useState<boolean>(false);

  // Informar el avance a la barra de pasos
  useEffect(() => {
    onProgress?.({
      professional: selectedProfessional?.name ?? null,
      canChangeProfessional: professionals.length > 1,
      date: selectedDate || null,
      time: selectedSlot || null,
      reviewing,
      done: success,
    });
  }, [selectedProfessional, professionals.length, selectedDate, selectedSlot, reviewing, success]);

  // Volver a un paso pedido desde la barra
  useEffect(() => {
    if (!jumpTo) return;
    // Volver a la agenda conserva lo elegido para poder ajustarlo
    setReviewing(false);
    setError('');
  }, [jumpTo?.nonce]);

  useEffect(() => {
    db.businessAcceptsOnlinePayments(business.id).then(setAcceptsOnlinePayments);
  }, [business.id]);

  // El personal del negocio registra citas sin cobro en línea (la base de datos las marca como manuales)
  const isStaffBooking = Boolean(
    currentUser &&
      (currentUser.role === 'superadmin' ||
        (currentUser.business_id === business.id &&
          (currentUser.role === 'admin' || (currentUser.role === 'branch_admin' && currentUser.branch_id === branch?.id))))
  );
  const paymentMode =
    !isStaffBooking && acceptsOnlinePayments && Number(service.price) > 0 ? service.payment_mode || 'none' : 'none';
  const upfrontAmount =
    paymentMode === 'full'
      ? Number(service.price)
      : paymentMode === 'deposit'
        ? Math.max(Math.round(Number(service.price) * (service.deposit_percent || 50)) / 100, 0.01)
        : 0;

  // Navegación del minicalendario interactivo
  const [currentMonth, setCurrentMonth] = useState<Date>(new Date());

  useEffect(() => {
    const loadProfessionals = async () => {
      try {
        const data = await db.getProfessionals(business.id);
        // Profesionales que hacen este servicio y atienden en la sucursal elegida
        const filtered = data.filter(
          (p) =>
            p.is_active !== false &&
            p.service_ids?.includes(service.id) &&
            schedules.some((sch) => sch.professional_id === p.id && sch.branch_id === branch?.id)
        );
        setProfessionals(filtered);
        // Con un solo profesional no hay nada que elegir: se salta ese paso
        setSelectedProfessional(filtered.length === 1 ? filtered[0] : null);
        setSelectedDate('');
        setSelectedSlot('');
      } catch (err) {
        console.error('Error al cargar profesionales:', err);
      }
    };
    loadProfessionals();
  }, [business.id, service.id, branch?.id, schedules]);

  useEffect(() => {
    if (!selectedProfessional || !selectedDate) return;

    // La disponibilidad se calcula en la base de datos: ve todas las citas (no solo las del cliente),
    // descansos, feriados, anticipación mínima y la zona horaria del negocio.
    const fetchSlots = async () => {
      try {
        setLoading(true);
        setError('');
        const slots = await db.getAvailableSlots(selectedProfessional.id, service.id, selectedDate, branch!.id);
        setAvailableSlots(slots);
        setSelectedSlot('');
      } catch (err: any) {
        console.error('Error al calcular horarios:', err);
        setAvailableSlots([]);
        setError(err.message || 'No se pudo consultar la disponibilidad.');
      } finally {
        setLoading(false);
      }
    };

    fetchSlots();
  }, [selectedProfessional, selectedDate, service.id, branch?.id]);

  const handlePayNow = async (appointmentId: string) => {
    try {
      setRedirectingToPayment(true);
      setError('');
      const { redirectUrl } = await db.preparePayment(appointmentId);
      // PayPhone exige abrir el formulario en una pestaña completa (no iframe)
      window.location.href = redirectUrl;
    } catch (err: any) {
      setRedirectingToPayment(false);
      setError(err.message || 'No se pudo iniciar el pago.');
    }
  };

  const handleBookingSubmit = async () => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }

    if (!selectedProfessional || !selectedDate || !selectedSlot) {
      setError('Por favor selecciona un profesional, fecha y hora disponible.');
      return;
    }

    try {
      setLoading(true);
      setError('');

      // Reserva transaccional: la base de datos valida el horario y bloquea la doble reserva
      const appointment = await db.bookAppointment({
        serviceId: service.id,
        branchId: branch!.id,
        professionalId: selectedProfessional.id,
        date: selectedDate,
        startTime: selectedSlot,
        notes
      });

      setBookedAppointment(appointment);
      setSuccess(true);
    } catch (err: any) {
      setError(err.message || 'Error al procesar la reserva. Inténtalo de nuevo.');
      // Refrescar horarios: alguien pudo haber tomado el cupo
      if (selectedProfessional && selectedDate) {
        db.getAvailableSlots(selectedProfessional.id, service.id, selectedDate, branch!.id).then(setAvailableSlots).catch(() => undefined);
      }
    } finally {
      setLoading(false);
    }
  };

  // Generar cuadrícula de días para el calendario mensual interactivo
  const getDaysInMonth = (date: Date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    const days: Date[] = [];

    // Rellenar días del mes anterior para cuadrar la cuadrícula (Lunes a Domingo)
    let startOffset = firstDay.getDay() - 1; // 0 = Lunes, 6 = Domingo
    if (startOffset < 0) startOffset = 6;

    for (let i = startOffset; i > 0; i--) {
      days.push(new Date(year, month, 1 - i));
    }

    // Días del mes actual
    for (let i = 1; i <= lastDay.getDate(); i++) {
      days.push(new Date(year, month, i));
    }

    return days;
  };

  const handlePrevMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonth(new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 1));
  };

  const formatMonthYear = (date: Date) => {
    return date.toLocaleDateString('es-EC', { month: 'long', year: 'numeric' });
  };

  /** "jueves 4 de diciembre" */
  const prettyDate = (ymd: string) => {
    if (!ymd) return '';
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
  };

  const daysGrid = getDaysInMonth(currentMonth);
  const weekDays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  // Reserva creada pero pendiente de pago: el cupo queda apartado por unos minutos
  if (success && bookedAppointment?.status === 'awaiting_payment') {
    const expires = bookedAppointment.payment_expires_at ? new Date(bookedAppointment.payment_expires_at) : null;
    return (
      <div className="bg-[#1c2128] rounded-xl border border-[#2d333b] shadow-2xl p-8 text-center max-w-lg mx-auto" id="booking-payment-box">
        <div className="bg-sky-500/10 text-sky-300 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 border border-sky-500/20">
          <CreditCard className="w-8 h-8" />
        </div>
        <h3 className="font-display italic font-bold text-2xl text-[#c5a059]">Completa tu pago para confirmar</h3>
        <p className="text-[#e2e8f0]/80 text-sm mt-3 leading-relaxed">
          Apartamos tu cita de <strong>{service.name}</strong> el <strong>{prettyDate(selectedDate)}</strong> a las <strong>{selectedSlot}</strong>.
        </p>
        <div className="mt-4 bg-[#0f1115] border border-[#2d333b] rounded-lg p-4 text-left space-y-1.5">
          <div className="flex justify-between text-xs text-[#e2e8f0]/70">
            <span>Valor del servicio{Number(bookedAppointment.tax_rate_added) > 0 ? ` (con IVA ${Number(bookedAppointment.tax_rate_added)} %)` : ''}</span><span className="font-mono">{money(withTax(bookedAppointment.price_at_booking, bookedAppointment))}</span>
          </div>
          <div className="flex justify-between text-sm font-bold text-[#e2e8f0]">
            <span>{Number(bookedAppointment.amount_due) < Number(bookedAppointment.price_at_booking) ? 'Abono a pagar ahora' : 'Total a pagar ahora'}</span>
            <span className="font-mono text-[#c5a059]">{money(withTax(bookedAppointment.amount_due, bookedAppointment))}</span>
          </div>
          {Number(bookedAppointment.amount_due) < Number(bookedAppointment.price_at_booking) && (
            <div className="flex justify-between text-xs text-[#e2e8f0]/70">
              <span>Saldo a pagar en el local (o en línea desde "Mis Reservas")</span>
              <span className="font-mono">{money(withTax(Number(bookedAppointment.price_at_booking) - Number(bookedAppointment.amount_due), bookedAppointment))}</span>
            </div>
          )}
          {expires && (
            <p className="text-micro text-amber-300/80 pt-1">
              Tienes hasta las {expires.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })} para pagar; luego el horario se libera.
            </p>
          )}
        </div>
        <p className="mt-3 text-micro text-[#e2e8f0]/70">{NO_REFUND_NOTICE}</p>
        {error && (
          <p className="mt-3 text-xs text-red-400 bg-red-950/20 border border-red-900/40 rounded-lg p-2.5">{error}</p>
        )}
        <button
          onClick={() => handlePayNow(bookedAppointment.id)}
          disabled={redirectingToPayment}
          className="mt-6 w-full bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold uppercase tracking-wider text-xs py-3 rounded-lg transition-colors flex items-center justify-center gap-2"
          id="pay-now-btn"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>{redirectingToPayment ? 'Abriendo PayPhone…' : 'Pagar con PayPhone'}</span>
        </button>
        <button
          onClick={() => { setSuccess(false); onSuccess(); }}
          className="mt-2 w-full text-[#e2e8f0]/70 hover:text-[#e2e8f0] text-xs py-2"
        >
          Pagar más tarde desde "Mis Reservas"
        </button>
      </div>
    );
  }

  if (success) {
    return (
      <div className="bg-[#1c2128] rounded-xl border border-[#2d333b] shadow-2xl p-8 text-center max-w-lg mx-auto" id="booking-success-box">
        <div className="bg-emerald-500/10 text-emerald-400 w-16 h-16 rounded-full flex items-center justify-center mx-auto mb-4 border border-emerald-500/20">
          <Check className="w-8 h-8" />
        </div>
        <h3 className="font-display italic font-bold text-2xl text-[#c5a059]">
          {bookedAppointment?.status === 'pending' ? 'Cita solicitada' : 'Cita confirmada'}
        </h3>
        <p className="text-[#e2e8f0]/80 text-sm mt-3 leading-relaxed">
          Se ha agendado tu cita de <strong>{service.name}</strong> para el día <strong>{prettyDate(selectedDate)}</strong> a las <strong>{selectedSlot}</strong>.
          {bookedAppointment?.status === 'pending' && ' El negocio la confirmará en breve.'}
        </p>
        <p className="text-[#e2e8f0]/70 text-xs mt-2 bg-[#0f1115] border border-[#2d333b] p-3 rounded-lg leading-relaxed">
          Te enviamos los detalles por correo. El día anterior recibirás un recordatorio.
        </p>
        <button
          onClick={() => {
            setSuccess(false);
            onSuccess();
          }}
          className="mt-6 w-full bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold uppercase tracking-wider text-xs py-2.5 rounded-lg transition-colors"
          id="success-done-btn"
        >
          Ver Mis Reservas
        </button>
      </div>
    );
  }

  const StepLabel = ({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) => (
    <span className="block text-xs font-bold text-[#e2e8f0]/80 uppercase tracking-widest flex items-center gap-1.5">
      {icon}
      <span>{children}</span>
    </span>
  );

  /** Hora de fin según la duración del servicio ("11:00" + 45 min → "11:45"). */
  const endTime = (start: string) => {
    const [h, m] = start.split(':').map(Number);
    const total = h * 60 + m + Number(service.duration_minutes || 0);
    return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };

  const price = Number(service.price || 0);
  const payNow = paymentMode === 'none' ? 0 : upfrontAmount;
  const balance = Math.max(Math.round((price - payNow) * 100) / 100, 0);
  const submitLabel = loading
    ? 'Reservando…'
    : isStaffBooking
      ? 'Registrar cita'
      : paymentMode === 'deposit'
        ? `Reservar y abonar ${money(payNow)}`
        : paymentMode !== 'none'
          ? `Reservar y pagar ${money(payNow)}`
          : 'Confirmar reserva';

  // ------------------------------------------------------------------ PREFACTURA
  if (reviewing && selectedProfessional && selectedDate && selectedSlot) {
    const Row = ({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) => (
      <div className={`flex justify-between gap-4 ${strong ? 'text-sm font-bold text-[#e2e8f0]' : 'text-xs text-[#e2e8f0]/70'}`}>
        <span>{label}</span>
        <span className="text-right font-mono">{children}</span>
      </div>
    );
    return (
      <div className="bg-[#16191f] rounded-xl border border-[#2d333b] overflow-hidden" id="booking-invoice">
        {/* Encabezado tipo comprobante */}
        <div className="bg-[#0f1115] border-b border-dashed border-[#2d333b] px-5 py-4 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <span className="block text-micro font-bold uppercase tracking-widest text-[#e2e8f0]/70">Prefactura · resumen de tu reserva</span>
            <h4 className="font-display italic font-bold text-lg text-[#c5a059] leading-tight truncate">{business.name}</h4>
            {branch && (
              <span className="block text-micro text-[#e2e8f0]/70 truncate">
                {branch.name} · {branch.address}
              </span>
            )}
          </div>
          <FileText className="w-6 h-6 text-[#c5a059]/60 shrink-0" aria-hidden="true" />
        </div>

        <div className="p-5 space-y-4">
          {/* Cliente y cita */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="bg-[#0f1115] border border-[#2d333b] rounded-lg p-3">
              <span className="block text-micro font-bold uppercase tracking-widest text-[#e2e8f0]/70 mb-1">Cliente</span>
              {currentUser ? (
                <>
                  <span className="block font-semibold text-[#e2e8f0] truncate">{currentUser.full_name || currentUser.email}</span>
                  <span className="block text-[#e2e8f0]/70 truncate">{currentUser.email}</span>
                </>
              ) : (
                <span className="block text-[#e2e8f0]/70">Ingresa para completar la reserva</span>
              )}
            </div>
            <div className="bg-[#0f1115] border border-[#2d333b] rounded-lg p-3">
              <span className="block text-micro font-bold uppercase tracking-widest text-[#e2e8f0]/70 mb-1">Cita</span>
              <span className="block font-semibold text-[#e2e8f0] first-letter:uppercase">{prettyDate(selectedDate)}</span>
              <span className="block text-[#e2e8f0]/70">
                {selectedSlot} – {endTime(selectedSlot)} · con {selectedProfessional.name}
              </span>
            </div>
          </div>

          {/* Detalle */}
          <div className="border border-[#2d333b] rounded-lg overflow-hidden">
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 bg-[#0f1115] px-3 py-2 text-micro font-bold uppercase tracking-widest text-[#e2e8f0]/70">
              <span>Detalle</span>
              <span className="text-center">Cant.</span>
              <span className="text-right">Valor</span>
            </div>
            <div className="grid grid-cols-[1fr_auto_auto] gap-3 px-3 py-2.5 text-xs items-center">
              <span className="min-w-0">
                <span className="block font-semibold text-[#e2e8f0] truncate">{service.name}</span>
                <span className="block text-micro text-[#e2e8f0]/70">{service.duration_minutes} min</span>
              </span>
              <span className="text-center font-mono text-[#e2e8f0]/70">1</span>
              <span className="text-right font-mono text-[#e2e8f0]">{money(price)}</span>
            </div>
          </div>

          {/* Totales */}
          <div className="space-y-1.5 border-t border-dashed border-[#2d333b] pt-3">
            <Row label="Subtotal">{money(price)}</Row>
            <Row label="Total" strong><span className="text-[#c5a059]">{money(price)}</span></Row>
            {paymentMode !== 'none' && (
              <>
                <Row label={paymentMode === 'deposit' ? `Abono en línea ahora (${service.deposit_percent || 50} %)` : 'Pago en línea ahora'}>
                  <span className="text-sky-300 font-bold">{money(payNow)}</span>
                </Row>
                {balance > 0 && <Row label="Saldo a pagar en el local">{money(balance)}</Row>}
              </>
            )}
            {paymentMode === 'none' && !isStaffBooking && <Row label="Forma de pago">En el local</Row>}
            <p className="text-micro text-[#e2e8f0]/70 pt-1">
              Valores en USD. Este resumen no es un comprobante tributario; la factura la emite el negocio.
            </p>
          </div>

          {/* Notas */}
          <label className="block space-y-1.5">
            <span className="block text-micro font-bold text-[#e2e8f0]/70 uppercase flex items-center gap-1">
              <FileText className="w-3 h-3 text-[#c5a059]" />
              Notas para el negocio (opcional)
            </span>
            <textarea
              rows={2}
              placeholder="Ej. alergias o indicaciones especiales"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
            />
          </label>

          {/* Condiciones */}
          <ul className="text-micro text-[#e2e8f0]/70 space-y-1 list-disc pl-4">
            {paymentMode !== 'none' && <li>{NO_REFUND_NOTICE}</li>}
            {business.cancellation_hours != null && business.cancellation_hours > 0 && (
              <li>Puedes cancelar desde "Mis Reservas" hasta {business.cancellation_hours} h antes de la cita.</li>
            )}
            {isStaffBooking && <li className="text-amber-300">Estás registrando la cita como personal del negocio: no se cobra en línea.</li>}
          </ul>

          {error && (
            <div className="bg-[#0f1115] border border-red-500/50 text-red-300 text-xs p-3.5 rounded-lg flex items-center gap-2" role="alert">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <p className="font-semibold">{error}</p>
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
            <button
              type="button"
              onClick={() => { setReviewing(false); setError(''); }}
              className="w-full sm:w-auto border border-[#2d333b] hover:border-[#c5a059]/50 text-[#e2e8f0]/80 text-xs font-bold uppercase tracking-wider px-5 py-3 rounded-lg"
            >
              Modificar cita
            </button>
            {currentUser ? (
              <button
                type="button"
                onClick={handleBookingSubmit}
                disabled={loading}
                className="w-full sm:w-auto bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] text-xs font-bold uppercase tracking-wider px-6 py-3 rounded-lg flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98]"
                id="booking-confirm-btn"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                <span>{submitLabel}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onRequireAuth}
                className="w-full sm:w-auto bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider px-6 py-3 rounded-lg shadow-md"
                id="booking-auth-required-btn"
              >
                Ingresa para reservar
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------ CITA: profesional + día + hora
  return (
    <div className="bg-[#16191f] rounded-xl border border-[#2d333b] overflow-hidden" id="booking-wizard">
      {(paymentMode !== 'none' || isStaffBooking) && (
        <div className="bg-[#0f1115] border-b border-[#2d333b] px-5 py-2.5">
          {paymentMode !== 'none' && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
              <CreditCard className="w-3.5 h-3.5" />
              {paymentMode === 'full'
                ? `Pago en línea al reservar (${money(upfrontAmount)})`
                : `Abono en línea de ${money(upfrontAmount)} al reservar; el saldo se paga en el local`}
            </span>
          )}
          {isStaffBooking && (
            <span className="block text-micro font-semibold text-amber-300">
              Estás reservando como personal del negocio: la cita se registra sin cobro en línea.
            </span>
          )}
        </div>
      )}

      <div className="p-4 sm:p-5 space-y-4">
        {professionals.length === 0 ? (
          <Notice>
            <h5 className="text-xs font-bold text-[#e2e8f0]">Servicio no disponible en esta sucursal</h5>
            <p className="text-micro text-[#e2e8f0]/70 mt-0.5">Ningún profesional atiende este servicio aquí. Elige otro servicio u otra sucursal, o escribe al negocio.</p>
          </Notice>
        ) : (
          <>
            {/* Profesional: fila horizontal de opciones */}
            <div className="space-y-2">
              <StepLabel icon={<User className="w-3.5 h-3.5 text-[#c5a059]" />}>Profesional</StepLabel>
              <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]" id="professional-list" role="radiogroup" aria-label="Profesional">
                {professionals.map((prof) => {
                  const active = selectedProfessional?.id === prof.id;
                  return (
                    <button
                      type="button"
                      key={prof.id}
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        if (active) return;
                        setSelectedProfessional(prof);
                        setSelectedDate('');
                        setSelectedSlot('');
                      }}
                      className={`shrink-0 flex items-center gap-2.5 pl-1.5 pr-3.5 py-1.5 rounded-full border text-left transition-all ${
                        active
                          ? 'bg-[#c5a059] border-[#c5a059] text-[#0f1115]'
                          : 'bg-[#0f1115] border-[#2d333b] text-[#e2e8f0] hover:border-[#c5a059]/50'
                      }`}
                    >
                      {prof.avatar_url ? (
                        <img src={prof.avatar_url} alt="" className="w-8 h-8 rounded-full object-cover" referrerPolicy="no-referrer" />
                      ) : (
                        <span className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${active ? 'bg-[#0f1115]/20' : 'bg-[#c5a059]/15 text-[#c5a059]'}`}>
                          {prof.name.charAt(0)}
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="block text-xs font-bold leading-tight truncate max-w-[150px]">{prof.name}</span>
                        {prof.specialty && (
                          <span className={`block text-micro leading-tight truncate max-w-[150px] ${active ? 'text-[#0f1115]/70' : 'text-[#e2e8f0]/70'}`}>{prof.specialty}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Día y hora, lado a lado en pantallas grandes */}
            <div className="grid grid-cols-1 md:grid-cols-[minmax(0,360px)_1fr] gap-4 md:gap-6">
              <div className="space-y-2">
                <StepLabel icon={<CalendarIcon className="w-3.5 h-3.5 text-[#c5a059]" />}>Día</StepLabel>
                <div className="flex items-center justify-between px-1">
                  <span className="text-xs font-bold text-[#c5a059] uppercase tracking-wider">{formatMonthYear(currentMonth)}</span>
                  <div className="flex gap-1">
                    <button type="button" onClick={handlePrevMonth} aria-label="Mes anterior" className="p-1.5 rounded bg-[#0f1115] border border-[#2d333b] hover:bg-white/5 text-[#e2e8f0]/70">
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button type="button" onClick={handleNextMonth} aria-label="Mes siguiente" className="p-1.5 rounded bg-[#0f1115] border border-[#2d333b] hover:bg-white/5 text-[#e2e8f0]/70">
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
            {/* Cuadrícula de Calendario */}
            <div className="bg-[#0f1115] border border-[#2d333b] rounded-xl p-3">
              <div className="grid grid-cols-7 gap-1 text-center mb-1">
                {weekDays.map((day) => (
                  <span key={day} className="text-micro font-bold text-[#e2e8f0]/70 uppercase py-1">{day}</span>
                ))}
              </div>

              <div className="grid grid-cols-7 gap-1">
                {daysGrid.map((date, idx) => {
                  const today = new Date();
                  today.setHours(0,0,0,0);

                  const isPast = date < today;
                  const isCurrentMonth = date.getMonth() === currentMonth.getMonth();

                  // Supabase almacena el día de la semana (1 = Lunes, 7 = Domingo)
                  // JavaScript getDay() devuelve (0 = Domingo, 1 = Lunes, etc.)
                  let dayOfWeek = date.getDay();
                  if (dayOfWeek === 0) dayOfWeek = 7;

                  const worksThisDay = schedules.some(
                    (sch) => sch.professional_id === selectedProfessional?.id && sch.branch_id === branch?.id && sch.weekday === dayOfWeek
                  );
                  const maxDate = new Date(today);
                  maxDate.setDate(maxDate.getDate() + (business.max_advance_days ?? 60));
                  const isEnabled = Boolean(selectedProfessional) && !isPast && isCurrentMonth && worksThisDay && date <= maxDate;

                  // Formato para comparar "YYYY-MM-DD" en UTC/Local exacto
                  const offset = date.getTimezoneOffset();
                  const localDateStr = new Date(date.getTime() - (offset*60*1000)).toISOString().split('T')[0];
                  const isSelected = selectedDate === localDateStr;

                  return (
                    <button
                      type="button"
                      key={idx}
                      disabled={!isEnabled}
                      onClick={() => {
                        setSelectedDate(localDateStr);
                        setSelectedSlot('');
                      }}
                      aria-label={`${date.getDate()}${isEnabled ? ' disponible' : ' no disponible'}`}
                      className={`aspect-square text-xs font-semibold rounded-lg flex flex-col items-center justify-center transition-all ${
                        !isCurrentMonth
                          ? 'text-[#e2e8f0]/20'
                          : !isEnabled
                          ? 'text-[#e2e8f0]/35 bg-transparent cursor-not-allowed'
                          : isSelected
                          ? 'bg-[#c5a059] text-[#0f1115] font-bold shadow-md'
                          : 'bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0] hover:bg-white/5'
                      }`}
                    >
                      <span>{date.getDate()}</span>
                      {isEnabled && !isSelected && (
                        <span className="w-1.5 h-1.5 bg-[#c5a059] rounded-full mt-0.5" />
                      )}
                    </button>
                  );
                })}
                </div>
              </div>
              </div>

              <div className="space-y-2">
                <StepLabel icon={<Clock className="w-3.5 h-3.5 text-[#c5a059]" />}>
                  Hora{selectedDate && <span className="normal-case tracking-normal font-semibold text-[#c5a059]"> · {prettyDate(selectedDate)}</span>}
                </StepLabel>
                {!selectedProfessional ? (
                  <div className="flex items-center justify-center h-32 md:h-[calc(100%-1.75rem)] border border-dashed border-[#2d333b] rounded-xl text-xs text-[#e2e8f0]/70 text-center p-4">
                    Elige primero un profesional
                  </div>
                ) : !selectedDate ? (
                  <div className="flex items-center justify-center h-32 md:h-[calc(100%-1.75rem)] border border-dashed border-[#2d333b] rounded-xl text-xs text-[#e2e8f0]/70 text-center p-4">
                    Elige un día marcado con punto dorado
                  </div>
                ) : loading && !availableSlots.length ? (
                  <div className="flex items-center justify-center gap-2 h-32 bg-[#0f1115] rounded-xl border border-[#2d333b] text-xs text-[#c5a059]">
                    <Loader2 className="w-4 h-4 animate-spin" /> Buscando horarios…
                  </div>
                ) : availableSlots.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1.5 h-32 border border-[#2d333b] rounded-xl bg-[#0f1115] text-center p-4">
                    <AlertCircle className="w-5 h-5 text-red-400" />
                    <span className="text-xs font-bold text-[#e2e8f0]">No quedan horas este día</span>
                    <span className="text-micro text-[#e2e8f0]/70">Elige otro día en el calendario</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-5 gap-2 md:max-h-[320px] md:overflow-y-auto md:pr-1" id="available-slots" role="radiogroup" aria-label="Horas disponibles">
                    {availableSlots.map((slot) => {
                      const isSelected = selectedSlot === slot;
                      return (
                        <button
                          type="button"
                          key={slot}
                          role="radio"
                          aria-checked={isSelected}
                          onClick={() => setSelectedSlot(slot)}
                          className={`py-2.5 rounded-lg border text-center font-mono font-bold text-xs transition-all ${
                            isSelected
                              ? 'bg-[#c5a059] border-[#c5a059] text-[#0f1115] shadow-md'
                              : 'bg-[#0f1115] border-[#2d333b] text-[#e2e8f0] hover:border-[#c5a059]/50 hover:bg-white/5'
                          }`}
                        >
                          {slot}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {error && (
          <div className="bg-[#0f1115] border border-red-500/50 text-red-300 text-xs p-3.5 rounded-lg flex items-center gap-2" role="alert">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <p className="font-semibold">{error}</p>
          </div>
        )}
      </div>

      {/* Barra inferior: resumen corto y paso a la prefactura */}
      {selectedSlot && (
        <div className="sticky bottom-0 z-10 border-t border-[#2d333b] bg-[#0f1115]/95 backdrop-blur px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="block text-xs font-semibold text-[#e2e8f0] first-letter:uppercase truncate">
              {prettyDate(selectedDate)} · {selectedSlot}
            </span>
            <span className="block text-micro text-[#e2e8f0]/70 truncate">
              {selectedProfessional?.name} · <span className="font-mono text-[#c5a059]">{money(price)}</span>
            </span>
          </div>
          <button
            type="button"
            onClick={() => { setReviewing(true); setError(''); }}
            className="shrink-0 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider px-5 py-3 rounded-lg flex items-center gap-1.5 shadow-md active:scale-[0.98]"
            id="booking-review-btn"
          >
            Continuar <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
