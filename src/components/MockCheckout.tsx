import React, { useEffect, useState } from 'react';
import { CreditCard, FlaskConical, Loader2 } from 'lucide-react';
import { db } from '../lib/db';
import { money } from '../lib/format';
import { PaymentSummary, Profile } from '../types';

interface MockCheckoutProps {
  currentUser: Profile | null;
  onNavigate: (view: string) => void;
  onRequireAuth: () => void;
}

/**
 * Pasarela SIMULADA para desarrollo y demos (ambiente "mock").
 * Imita el formulario de PayPhone sin realizar cobros reales.
 */
export default function MockCheckout({ currentUser, onNavigate, onRequireAuth }: MockCheckoutProps) {
  const clientTransactionId = new URLSearchParams(window.location.search).get('tx') || '';
  const [payment, setPayment] = useState<PaymentSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!currentUser || !clientTransactionId) return;
    db.getMockPayment(clientTransactionId).then(setPayment).catch((err) => setError(err.message));
  }, [currentUser, clientTransactionId]);

  const finish = async (approved: boolean) => {
    try {
      setProcessing(true);
      await db.completeMockPayment(clientTransactionId, approved);
      // Igual que PayPhone: volver a la URL de respuesta
      window.location.href = `/pago/resultado?clientTransactionId=${encodeURIComponent(clientTransactionId)}`;
    } catch (err: any) {
      setError(err.message);
      setProcessing(false);
    }
  };

  if (!currentUser) {
    return (
      <div className="max-w-md mx-auto px-4 py-16 text-center text-[#e2e8f0]">
        <p className="text-sm">Inicia sesión para continuar con el pago.</p>
        <button onClick={onRequireAuth} className="mt-4 bg-[#c5a059] text-[#0f1115] font-bold text-xs px-4 py-2 rounded-lg">Ingresar</button>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-12" id="mock-checkout">
      <div className="bg-white rounded-2xl shadow-2xl overflow-hidden text-slate-800">
        <div className="bg-[#ff6b00] text-white px-6 py-4 flex items-center justify-between">
          <span className="font-bold tracking-tight">Pago seguro</span>
          <span className="flex items-center gap-1 text-[10px] font-bold uppercase bg-white/20 px-2 py-1 rounded">
            <FlaskConical className="w-3 h-3" /> Simulación
          </span>
        </div>
        <div className="p-6 space-y-4">
          {error && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-2.5">{error}</p>}
          {!payment && !error && <Loader2 className="w-8 h-8 text-[#ff6b00] mx-auto animate-spin" />}
          {payment && (
            <>
              <div className="text-center">
                <p className="text-xs text-slate-500">{payment.appointment?.business?.name}</p>
                <p className="text-3xl font-bold mt-1">{money(payment.amount)}</p>
                <p className="text-xs text-slate-500 mt-1">
                  {payment.kind === 'deposit' ? 'Abono' : 'Pago total'} · {payment.appointment?.service?.name}
                </p>
              </div>
              <div className="border border-slate-200 rounded-xl p-4 space-y-2 bg-slate-50">
                <div className="flex items-center gap-2 text-sm text-slate-600">
                  <CreditCard className="w-4 h-4" /> 4242 4242 4242 4242 · 12/30 · 123
                </div>
                <p className="text-[11px] text-slate-500">
                  Esta pantalla reemplaza al formulario de PayPhone mientras el negocio usa el ambiente "Simulación". No se realiza ningún cobro.
                </p>
              </div>
              {payment.status === 'created' ? (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => finish(false)}
                    disabled={processing}
                    className="border border-slate-300 hover:bg-slate-100 text-slate-700 font-semibold text-sm py-2.5 rounded-lg"
                  >
                    Rechazar
                  </button>
                  <button
                    onClick={() => finish(true)}
                    disabled={processing}
                    className="bg-[#ff6b00] hover:bg-[#e55f00] text-white font-semibold text-sm py-2.5 rounded-lg"
                    id="mock-approve-btn"
                  >
                    {processing ? 'Procesando…' : 'Aprobar pago'}
                  </button>
                </div>
              ) : (
                <p className="text-center text-sm text-slate-600">Este pago ya fue procesado ({payment.status}).</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
