import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, CreditCard } from 'lucide-react';
import { Business } from '../types';
import { PLAN_NAMES } from '../content/landing';

interface SubscriptionBannerProps {
  business: Business;
  /** Abre la pestaña "Mi Plan" para pagar o renovar. */
  onChoosePlan: () => void;
}

const DAY = 86400000;

/** Estado del plan del negocio: días de prueba restantes, prueba vencida, plan por vencer o activo. */
export default function SubscriptionBanner({ business, onChoosePlan }: SubscriptionBannerProps) {
  const status = business.subscription_status || 'active';
  const trialEnds = business.trial_ends_at ? new Date(business.trial_ends_at) : null;
  const daysLeft = trialEnds ? Math.ceil((trialEnds.getTime() - Date.now()) / DAY) : null;
  const trialExpired = status === 'trialing' && daysLeft !== null && daysLeft <= 0;
  const blocked = trialExpired || status === 'past_due' || status === 'canceled';
  const planName = PLAN_NAMES[business.plan || 'profesional'] || 'Profesional';
  const periodEnd = business.current_period_end ? new Date(business.current_period_end) : null;
  const periodDaysLeft = periodEnd ? Math.ceil((periodEnd.getTime() - Date.now()) / DAY) : null;

  const button = (label: string, cls: string) => (
    <button
      type="button"
      onClick={onChoosePlan}
      className={`shrink-0 inline-flex items-center justify-center gap-1.5 font-bold text-xs px-4 py-2.5 rounded-lg ${cls}`}
      id="subscription-banner-cta"
    >
      <CreditCard className="w-4 h-4" /> {label}
    </button>
  );

  if (status === 'active') {
    // Plan pagado: aviso de renovación los últimos 5 días y durante los 3 de gracia
    if (periodDaysLeft !== null && periodDaysLeft <= 5) {
      const overdue = periodDaysLeft <= 0;
      return (
        <div
          className={`mb-6 rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${overdue ? 'border-red-300 bg-red-50' : 'border-amber-300 bg-amber-50'}`}
          id="subscription-banner"
          role={overdue ? 'alert' : undefined}
        >
          <div className={`flex items-start gap-2 text-sm ${overdue ? 'text-red-800' : 'text-amber-900'}`}>
            <Clock className="w-5 h-5 shrink-0 mt-0.5" />
            <span>
              {overdue ? (
                <>
                  <strong>Tu plan {planName} venció.</strong> Tienes 3 días de gracia para renovarlo antes de que tu página deje de recibir reservas.
                </>
              ) : (
                <>
                  <strong>Tu plan {planName} vence {periodDaysLeft === 1 ? 'mañana' : `en ${periodDaysLeft} días`}</strong> ({periodEnd!.toLocaleDateString('es-EC')}). Renuévalo para no
                  interrumpir tus reservas.
                </>
              )}
            </span>
          </div>
          {button('Renovar mi plan', overdue ? 'bg-red-600 hover:bg-red-700 text-white' : 'bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115]')}
        </div>
      );
    }
    return (
      <div className="mb-6 flex flex-wrap items-center gap-2 text-xs text-slate-600" id="subscription-banner">
        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
        <span>
          Plan <strong>{planName}</strong> activo
          {periodEnd ? ` · pagado hasta el ${periodEnd.toLocaleDateString('es-EC')}` : ''}
        </span>
        <button type="button" onClick={onChoosePlan} className="text-[#b08d4a] hover:underline font-semibold">
          Ver mi plan
        </button>
      </div>
    );
  }

  if (blocked) {
    return (
      <div className="mb-6 rounded-xl border border-red-300 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3" id="subscription-banner" role="alert">
        <div className="flex items-start gap-2 text-sm text-red-800">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
          <span>
            <strong>{trialExpired ? 'Tu prueba gratuita terminó.' : 'Tu suscripción no está activa.'}</strong>{' '}
            Tu página no recibe reservas en línea. Tus datos están a salvo: paga tu plan para seguir.
          </span>
        </div>
        {button('Activar mi plan', 'bg-red-600 hover:bg-red-700 text-white')}
      </div>
    );
  }

  // Prueba en curso
  const urgent = daysLeft !== null && daysLeft <= 3;
  return (
    <div
      className={`mb-6 rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
        urgent ? 'border-amber-300 bg-amber-50' : 'border-[#c5a059]/40 bg-[#c5a059]/10'
      }`}
      id="subscription-banner"
    >
      <div className={`flex items-start gap-2 text-sm ${urgent ? 'text-amber-900' : 'text-slate-700'}`}>
        <Clock className="w-5 h-5 shrink-0 mt-0.5 text-[#b08d4a]" />
        <span>
          <strong>Prueba gratuita:</strong> te {daysLeft === 1 ? 'queda 1 día' : `quedan ${daysLeft} días`} con todas las funciones del plan Profesional
          {trialEnds ? ` (hasta el ${trialEnds.toLocaleDateString('es-EC')})` : ''}. Si pagas ahora, tu plan empieza al terminar la prueba.
        </span>
      </div>
      {button('Elegir mi plan', 'bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115]')}
    </div>
  );
}
