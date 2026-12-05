import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { db } from '../lib/db';
import { money } from '../lib/format';
import type { SubscriptionPaymentSummary } from '../types';

interface PlanPaymentResultProps {
  onGoToPlan: () => void;
}

const LAST_KEY = 'reservasec:last-plan-payment';

/**
 * Retorno de PayPhone tras pagar el plan (/plan/respuesta?id=...&clientTransactionId=...).
 * Confirma de inmediato (PayPhone reversa el cobro si no se confirma en 5 minutos).
 * Con ?simulado=1 (solo en desarrollo) permite aprobar o rechazar sin cobro.
 */
export default function PlanPaymentResult({ onGoToPlan }: PlanPaymentResultProps) {
  const [payment, setPayment] = useState<SubscriptionPaymentSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [providerMessage, setProviderMessage] = useState<string | null>(null);
  const [mockTx, setMockTx] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);

  const confirm = async (params: Parameters<typeof db.confirmPlanPayment>[0], attempt = 1): Promise<void> => {
    try {
      const result = await db.confirmPlanPayment(params);
      setPayment(result);
      sessionStorage.setItem(LAST_KEY, JSON.stringify({ clientTransactionId: params.clientTransactionId, id: params.id ?? null }));
      window.history.replaceState({ view: 'plan-result' }, '', '/plan/respuesta');
    } catch (err: any) {
      if (attempt < 3) setTimeout(() => confirm(params, attempt + 1), 1500 * attempt);
      else setError(err.message || 'No pudimos confirmar el pago.');
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    let saved: { clientTransactionId?: string; id?: string | null } = {};
    try {
      saved = JSON.parse(sessionStorage.getItem(LAST_KEY) || '{}');
    } catch {
      saved = {};
    }
    const fromUrl = params.get('clientTransactionId') || params.get('clientTxId');
    const clientTransactionId = fromUrl || saved.clientTransactionId || null;
    if (!clientTransactionId) {
      setError('No se encontró la referencia del pago.');
      return;
    }
    if (fromUrl && params.get('simulado') === '1') {
      setMockTx(clientTransactionId);
      return;
    }
    const msg = fromUrl ? params.get('msg') : null;
    if (msg) setProviderMessage(msg.slice(0, 300));
    confirm({
      id: fromUrl ? params.get('id') : saved.id ?? null,
      clientTransactionId,
      cancelled: fromUrl ? params.get('cancelado') === '1' : false,
      returnQuery: fromUrl ? window.location.search : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const completeMock = async (approved: boolean) => {
    if (!mockTx) return;
    setBusy(true);
    await confirm({ clientTransactionId: mockTx, approved });
    setMockTx(null);
    setBusy(false);
  };

  const approved = payment?.status === 'approved';

  return (
    <div className="max-w-lg mx-auto px-4 py-16" id="plan-payment-result">
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-2xl shadow-2xl p-8 text-center text-[#e2e8f0]">
        {mockTx && !payment && (
          <>
            <h1 className="font-display italic font-bold text-xl text-[#c5a059]">Pago simulado del plan</h1>
            <p className="text-xs text-[#e2e8f0]/60 mt-2">Modo de desarrollo: elige el resultado. No se hace ningún cobro.</p>
            <div className="mt-6 flex flex-col sm:flex-row gap-2">
              <button
                disabled={busy}
                onClick={() => completeMock(true)}
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg"
                id="plan-mock-approve"
              >
                Aprobar pago
              </button>
              <button
                disabled={busy}
                onClick={() => completeMock(false)}
                className="flex-1 border border-[#2d333b] hover:border-red-400/50 text-[#e2e8f0]/80 font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg"
                id="plan-mock-reject"
              >
                Rechazar
              </button>
            </div>
          </>
        )}

        {!mockTx && !payment && !error && (
          <>
            <Loader2 className="w-12 h-12 text-[#c5a059] mx-auto animate-spin" />
            <h1 className="font-display italic font-bold text-xl text-[#c5a059] mt-4">Confirmando el pago de tu plan…</h1>
            <p className="text-xs text-[#e2e8f0]/60 mt-2">No cierres esta ventana. Esto toma solo unos segundos.</p>
          </>
        )}

        {error && (
          <>
            <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto" />
            <h1 className="font-display italic font-bold text-xl text-amber-300 mt-4">No pudimos confirmar el pago</h1>
            <p className="text-xs text-[#e2e8f0]/70 mt-2">{error}</p>
            <p className="text-[11px] text-[#e2e8f0]/50 mt-3">
              Si se hizo un cobro y no se confirma, PayPhone lo reversa automáticamente. Revisa el estado en "Mi Plan".
            </p>
          </>
        )}

        {payment && (
          <>
            {approved ? <CheckCircle2 className="w-14 h-14 text-emerald-400 mx-auto" /> : <XCircle className="w-14 h-14 text-red-400 mx-auto" />}
            <h1 className="font-display italic font-bold text-2xl text-[#c5a059] mt-4">
              {approved ? '¡Tu plan está activo!' : 'El pago no se completó'}
            </h1>
            <p className="text-sm text-[#e2e8f0]/70 mt-2">
              {approved
                ? 'Gracias. Te enviamos el comprobante por correo.'
                : 'No se hizo ningún cobro. Puedes intentarlo de nuevo desde "Mi Plan".'}
            </p>
            {!approved && providerMessage && (
              <p className="mt-3 text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">PayPhone: {providerMessage}</p>
            )}
            <div className="mt-5 bg-[#0f1115] border border-[#2d333b] rounded-xl p-4 text-left text-xs space-y-1.5">
              <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Plan</span><span>{payment.plan_name} · {payment.cycle === 'annual' ? 'anual' : 'mensual'}</span></div>
              {payment.extra_professionals > 0 && (
                <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Profesionales adicionales</span><span>{payment.extra_professionals}</span></div>
              )}
              <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Total</span><span className="font-mono font-bold">{money(payment.amount)}</span></div>
              {approved && payment.period_end && (
                <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Pagado hasta</span><span>{new Date(payment.period_end).toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>
              )}
              {payment.authorization_code && (
                <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Autorización</span><span className="font-mono">{payment.authorization_code}</span></div>
              )}
              {payment.card_brand && (
                <div className="flex justify-between"><span className="text-[#e2e8f0]/50">Tarjeta</span><span>{payment.card_brand}{payment.last_digits ? ` •••• ${payment.last_digits}` : ''}</span></div>
              )}
              {payment.environment !== 'live' && (
                <p className="text-[10px] text-amber-300/80 pt-1">
                  {payment.environment === 'mock' ? 'Pago simulado: no hubo cobro real.' : 'Ambiente de PRUEBAS de PayPhone: no hubo cobro real.'}
                </p>
              )}
            </div>
          </>
        )}

        {!mockTx && (
          <button
            onClick={onGoToPlan}
            className="mt-6 w-full bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg"
            id="plan-result-back"
          >
            Ir a Mi Plan
          </button>
        )}
      </div>
    </div>
  );
}
