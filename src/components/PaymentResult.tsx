import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, XCircle, Loader2, AlertTriangle } from 'lucide-react';
import { db } from '../lib/db';
import { formatDateLong, money, statusLabel } from '../lib/format';
import { PaymentSummary } from '../types';

interface PaymentResultProps {
  onNavigate: (view: string) => void;
}

/**
 * Página de retorno de PayPhone (/pago/respuesta?id=...&clientTransactionId=...).
 * Confirma la transacción en el servidor de inmediato (PayPhone reversa si no se confirma en 5 minutos).
 */
const LAST_PAYMENT_KEY = 'reservasec:last-payment';

export default function PaymentResult({ onNavigate }: PaymentResultProps) {
  const [payment, setPayment] = useState<PaymentSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [providerMessage, setProviderMessage] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const params = new URLSearchParams(window.location.search);
    // Al recargar la página la URL ya no trae los parámetros: se usa la última referencia de esta pestaña
    let saved: { clientTransactionId?: string; id?: string | null; cancelled?: boolean; msg?: string | null } = {};
    try {
      saved = JSON.parse(sessionStorage.getItem(LAST_PAYMENT_KEY) || '{}');
    } catch {
      saved = {};
    }
    const fromUrl = params.get('clientTransactionId') || params.get('clientTxId');
    const clientTransactionId = fromUrl || saved.clientTransactionId || null;
    const id = fromUrl ? params.get('id') : saved.id ?? null;
    const cancelled = fromUrl ? params.get('cancelado') === '1' : Boolean(saved.cancelled);
    // PayPhone devuelve ?msg=... cuando rechaza el pago antes de mostrar el formulario (p. ej. dominio no autorizado)
    const msg = fromUrl ? params.get('msg') : saved.msg ?? null;
    if (msg) setProviderMessage(msg.slice(0, 300));

    if (!clientTransactionId) {
      setError('No se encontró la referencia del pago.');
      return;
    }

    const confirm = async (attempt = 1): Promise<void> => {
      try {
        const result = await db.confirmPayment({ id, clientTransactionId, cancelled, returnQuery: fromUrl ? window.location.search : undefined });
        setPayment(result);
        sessionStorage.setItem(LAST_PAYMENT_KEY, JSON.stringify({ clientTransactionId, id, cancelled, msg }));
        // Quitar los parámetros de la URL para que recargar no vuelva a confirmar
        window.history.replaceState({ view: 'payment-result' }, '', '/pago/respuesta');
      } catch (err: any) {
        if (attempt < 3) {
          setTimeout(() => confirm(attempt + 1), 1500 * attempt);
        } else {
          setError(err.message || 'No pudimos confirmar el pago.');
        }
      }
    };
    confirm();
  }, []);

  const approved = payment?.status === 'approved';
  const apt = payment?.appointment;

  return (
    <div className="max-w-lg mx-auto px-4 py-16" id="payment-result-view">
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-2xl shadow-2xl p-8 text-center text-[#e2e8f0]">
        {!payment && !error && (
          <>
            <Loader2 className="w-12 h-12 text-[#c5a059] mx-auto animate-spin" />
            <h1 className="font-display italic font-bold text-xl text-[#c5a059] mt-4">Confirmando tu pago…</h1>
            <p className="text-xs text-[#e2e8f0]/60 mt-2">No cierres esta ventana. Esto toma solo unos segundos.</p>
          </>
        )}

        {error && (
          <>
            <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto" />
            <h1 className="font-display italic font-bold text-xl text-amber-300 mt-4">No pudimos confirmar el pago</h1>
            <p className="text-xs text-[#e2e8f0]/70 mt-2">{error}</p>
            <p className="text-[11px] text-[#e2e8f0]/50 mt-3">
              Si se realizó un cobro y no se confirma, PayPhone lo reversa automáticamente. Revisa el estado en "Mis Reservas".
            </p>
          </>
        )}

        {payment && (
          <>
            {approved ? (
              <CheckCircle2 className="w-14 h-14 text-emerald-400 mx-auto" />
            ) : (
              <XCircle className="w-14 h-14 text-red-400 mx-auto" />
            )}
            <h1 className="font-display italic font-bold text-2xl text-[#c5a059] mt-4">
              {approved ? '¡Pago aprobado!' : payment.status === 'refunded' ? 'Pago reembolsado' : 'El pago no se completó'}
            </h1>
            <p className="text-sm text-[#e2e8f0]/70 mt-2">
              {approved
                ? payment?.kind === 'balance'
                  ? 'Pagaste el saldo: tu cita quedó pagada por completo. Te enviamos el detalle por correo.'
                  : payment?.kind === 'deposit'
                    ? 'Tu cita quedó confirmada con el abono. El saldo lo pagas en el local o en línea desde "Mis Reservas".'
                    : 'Tu cita quedó confirmada. Te enviamos el detalle por correo.'
                : 'No se realizó ningún cobro. Puedes intentarlo de nuevo desde "Mis Reservas" mientras tu horario siga apartado.'}
            </p>
            {!approved && providerMessage && (
              <p className="mt-3 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2" id="payment-provider-message">
                PayPhone: {providerMessage}
              </p>
            )}

            <div className="mt-5 bg-[#0f1115] border border-[#2d333b] rounded-xl p-4 text-left text-xs space-y-1.5">
              <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Monto</span><span className="font-mono font-bold">{money(payment.amount)}</span></div>
              <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Tipo</span><span>{payment.kind === 'deposit' ? 'Abono' : payment.kind === 'balance' ? 'Saldo (pago completo)' : 'Pago total'}</span></div>
              {payment.authorization_code && (
                <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Autorización</span><span className="font-mono">{payment.authorization_code}</span></div>
              )}
              {payment.card_brand && (
                <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Tarjeta</span><span>{payment.card_brand} •••• {payment.last_digits}</span></div>
              )}
              {apt && (
                <>
                  <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Servicio</span><span>{apt.service?.name}</span></div>
                  <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Negocio</span><span>{apt.business?.name}</span></div>
                  <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Fecha</span><span className="first-letter:uppercase">{formatDateLong(apt.appointment_date)} · {String(apt.start_time).slice(0, 5)}</span></div>
                  <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Estado de la cita</span><span>{statusLabel(apt.status)}</span></div>
                </>
              )}
              {payment.environment !== 'live' && (
                <p className="text-[10px] text-amber-300/80 pt-1">
                  {payment.environment === 'mock' ? 'Pago simulado: no hubo cobro real.' : 'Ambiente de PRUEBAS de PayPhone: no hubo cobro real.'}
                </p>
              )}
              {payment.notes && <p className="text-[10px] text-amber-300/80 pt-1">{payment.notes}</p>}
            </div>
          </>
        )}

        <div className="mt-6 flex flex-col sm:flex-row gap-2">
          <button
            onClick={() => onNavigate('my-appointments')}
            className="flex-1 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg"
          >
            Ver Mis Reservas
          </button>
          <button
            onClick={() => onNavigate('catalog')}
            className="flex-1 border border-[#2d333b] hover:border-[#c5a059]/40 text-[#e2e8f0]/80 font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg"
          >
            Ir al catálogo
          </button>
        </div>
      </div>
    </div>
  );
}
