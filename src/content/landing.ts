/**
 * Contenido de la landing para dueños de locales (/negocios).
 * Se comparte entre el frontend y el servidor (SEO: FAQ en datos estructurados).
 */

export const WHATSAPP_SALES = '593984056660';

/** Días de prueba gratuita (acceso completo al plan Profesional, sin tarjeta). */
export const TRIAL_DAYS = 15;

/** Profesional adicional (planes Esencial y Profesional), USD + IVA al mes. */
export const PROFESSIONAL_ADDON_PRICE = 5;

/** Precios en USD + IVA. El id coincide con businesses.plan en la base de datos. */
export const PLANS = [
  {
    id: 'esencial',
    name: 'Esencial',
    price: '25',
    annual: '250',
    period: 'al mes',
    description: 'Para profesionales independientes y locales pequeños.',
    features: [
      '1 sucursal',
      'Hasta 3 profesionales',
      `Profesional adicional: +$${PROFESSIONAL_ADDON_PRICE}/mes`,
      'Página de reservas 24/7',
      'Agenda sin choques de horario',
      'Recordatorios por correo',
      'Facturación SRI (50 facturas al mes)',
      'Métricas básicas',
    ],
    cta: 'Probar 15 días gratis',
    highlight: false,
  },
  {
    id: 'profesional',
    name: 'Profesional',
    price: '39',
    annual: '390',
    period: 'al mes',
    description: 'Para barberías, spas y consultorios con equipo.',
    features: [
      'Hasta 2 sucursales',
      'Hasta 8 profesionales',
      `Profesional adicional: +$${PROFESSIONAL_ADDON_PRICE}/mes`,
      'Cobros y abonos con PayPhone',
      'Facturación SRI ilimitada',
      'Declaración de IVA lista para presentar',
      'Métricas avanzadas y exportación',
      'Fichas de clientes',
    ],
    cta: 'Probar 15 días gratis',
    highlight: true,
  },
  {
    id: 'premium',
    name: 'Premium',
    price: '65',
    annual: '650',
    period: 'al mes',
    description: 'Para cadenas y centros con varias sucursales.',
    features: [
      'Hasta 5 sucursales',
      'Profesionales ilimitados',
      'Todo lo del plan Profesional',
      'Administradores por sucursal',
      'Métricas comparadas entre sucursales',
      'Acompañamiento en la configuración',
      'Soporte prioritario',
    ],
    cta: 'Probar 15 días gratis',
    highlight: false,
  },
];

export type PlanId = 'esencial' | 'profesional' | 'premium';
export type BillingCycle = 'monthly' | 'annual';

/**
 * Valor de un plan antes de IVA, en USD.
 * Anual = 10 meses (2 gratis), igual para los profesionales adicionales.
 * Premium ya incluye profesionales ilimitados.
 */
export function planQuote(planId: PlanId, cycle: BillingCycle, extraProfessionals = 0) {
  const plan = PLANS.find((p) => p.id === planId);
  if (!plan) throw new Error('Plan inválido');
  const extra = planId === 'premium' ? 0 : Math.max(0, Math.floor(extraProfessionals));
  const base = Number(cycle === 'annual' ? plan.annual : plan.price);
  const addon = extra * PROFESSIONAL_ADDON_PRICE * (cycle === 'annual' ? 10 : 1);
  return { plan, extra, base, addon, subtotal: base + addon };
}

/** Más de 5 sucursales: cotización personalizada. */
export const ENTERPRISE_NOTE = '¿Más de 5 sucursales? Escríbenos y te preparamos una propuesta a la medida.';

export const PLAN_NAMES: Record<string, string> = { esencial: 'Esencial', profesional: 'Profesional', premium: 'Premium' };

export const INDUSTRIES = [
  'Barberías', 'Peluquerías', 'Spas', 'Centros de estética', 'Clínicas', 'Odontología',
  'Fisioterapia', 'Psicología', 'Veterinarias', 'Estudios de tatuaje', 'Uñas y pestañas', 'Consultorios',
];

export const FAQS = [
  { q: '¿Cómo funciona la prueba gratis?', a: 'Tienes 15 días con todas las funciones del plan Profesional, sin ingresar tarjeta. Al terminar eliges tu plan; si no lo haces, tu página deja de recibir reservas, pero tus datos se conservan.' },
  { q: '¿Puedo manejar varias sucursales?', a: 'Sí. Cada sucursal tiene su dirección, sus servicios y precios, sus profesionales con horarios propios y su propio establecimiento para la facturación del SRI. El plan Profesional incluye 2 sucursales y Premium hasta 5.' },
  { q: '¿Y si necesito más profesionales?', a: `En los planes Esencial y Profesional puedes sumar profesionales adicionales por $${PROFESSIONAL_ADDON_PRICE} al mes cada uno, sin cambiar de plan. En Premium los profesionales son ilimitados.` },
  { q: '¿Necesito saber de tecnología?', a: 'No. Creas tu negocio en minutos, agregas tus servicios y profesionales, y compartes tu enlace por WhatsApp o Instagram.' },
  { q: '¿Cómo recibo los pagos?', a: 'Conectas tu cuenta de PayPhone Business. Los pagos con tarjeta o con la app PayPhone llegan directamente a tu cuenta; ReservasEC nunca retiene tu dinero.' },
  { q: '¿Qué pasa si un cliente no paga el abono?', a: 'El horario queda apartado unos minutos. Si no se completa el pago, se libera automáticamente para otro cliente.' },
  { q: '¿Puedo emitir facturas electrónicas del SRI?', a: 'Sí. Cargas tu firma electrónica y ReservasEC emite y envía al SRI la factura de cada cita atendida. Además calcula tu declaración de IVA y te recuerda la fecha de vencimiento.' },
  { q: '¿Puedo seguir agendando citas por teléfono?', a: 'Sí. Desde tu panel registras citas manuales y el sistema igual evita que se crucen con las reservas online.' },
  { q: '¿Mis clientes pueden cancelar?', a: 'Sí, dentro del plazo que tú definas (por ejemplo, hasta 12 horas antes). Después de ese plazo deben contactarte. Antes de pagar se les avisa que solo tienen reembolso si cancelan dentro de las 24 horas siguientes a su pago; pasado ese plazo, el pago o abono no se devuelve. Los reembolsos los haces desde tu panel.' },
  { q: '¿Puedo cobrar solo un abono?', a: 'Sí. Por cada servicio eliges si se cobra el total, un abono (por ejemplo 50 %) o nada en línea. Con abono, tu agenda muestra el saldo pendiente y lo marcas como pagado cuando el cliente paga en el local; el cliente también puede pagar el saldo en línea desde su perfil.' },
  { q: '¿Mis datos están seguros?', a: 'Cada negocio solo ve su propia información, los accesos están protegidos por roles y las credenciales de pago y de firma electrónica se guardan cifradas.' },
];

export const LANDING_SEO = {
  title: 'Software de reservas online y agenda para negocios en Ecuador | ReservasEC',
  description:
    'Agenda online 24/7 para tu negocio y sus sucursales en Ecuador: reservas sin choques, cobros con PayPhone, facturación SRI y métricas. Prueba 15 días gratis.',
};

export const HOME_SEO = {
  title: 'ReservasEC · Reserva citas online en barberías, spas y consultorios de Ecuador',
  description:
    'Reserva tu cita online en barberías, spas, clínicas y consultorios de Ecuador: horarios en tiempo real, pago seguro y confirmación inmediata.',
};

export const DEFAULT_OG_IMAGE =
  'https://images.unsplash.com/photo-1560066984-138dadb4c035?w=1200&h=630&fit=crop&auto=format&q=80';
