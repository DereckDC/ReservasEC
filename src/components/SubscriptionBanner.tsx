import React from 'react';
import { AlertTriangle, CheckCircle2, Clock, MessageCircle } from 'lucide-react';
import { Business } from '../types';
import { PLAN_NAMES, PLANS, WHATSAPP_SALES } from '../content/landing';

/** Estado del plan del negocio: días de prueba restantes, prueba vencida o plan activo. */
export default function SubscriptionBanner({ business }: { business: Business }) {
  const status = business.subscription_status || 'active';
  const trialEnds = business.trial_ends_at ? new Date(business.trial_ends_at) : null;
  const daysLeft = trialEnds ? Math.ceil((trialEnds.getTime() - Date.now()) / 86400000) : null;
  const trialExpired = status === 'trialing' && daysLeft !== null && daysLeft <= 0;
  const blocked = trialExpired || status === 'past_due' || status === 'canceled';
  const planName = PLAN_NAMES[business.plan || 'profesional'] || 'Profesional';
  const plan = PLANS.find((p) => p.id === business.plan);

  const contactUrl = (msg: string) => `https://wa.me/${WHATSAPP_SALES}?text=${encodeURIComponent(msg)}`;

  if (status === 'active') {
    return (
      <div className="mb-6 flex flex-wrap items-center gap-2 text-xs text-slate-600" id="subscription-banner">
        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
        <span>
          Plan <strong>{planName}</strong>{plan ? ` ($${plan.price}/mes)` : ''} activo
          {business.current_period_end ? ` · renueva el ${new Date(business.current_period_end).toLocaleDateString('es-EC')}` : ''}
        </span>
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
            Tu página no recibe reservas en línea. Tus datos están a salvo: activa un plan para seguir.
          </span>
        </div>
        <a
          href={contactUrl(`Hola, quiero activar mi plan de ReservasEC para "${business.name}".`)}
          target="_blank"
          rel="noopener noreferrer"
          className="shrink-0 inline-flex items-center justify-center gap-1.5 bg-red-600 hover:bg-red-700 text-white font-bold text-xs px-4 py-2.5 rounded-lg"
        >
          <MessageCircle className="w-4 h-4" /> Activar mi plan
        </a>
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
          {trialEnds ? ` (hasta el ${trialEnds.toLocaleDateString('es-EC')})` : ''}.
        </span>
      </div>
      <a
        href={contactUrl(`Hola, estoy probando ReservasEC con "${business.name}" y quiero elegir mi plan.`)}
        target="_blank"
        rel="noopener noreferrer"
        className="shrink-0 inline-flex items-center justify-center gap-1.5 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs px-4 py-2.5 rounded-lg"
      >
        Elegir mi plan
      </a>
    </div>
  );
}
