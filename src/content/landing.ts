/**
 * Contenido de la landing para dueños de locales (/negocios).
 * Se comparte entre el frontend y el servidor (SEO: FAQ en datos estructurados).
 */

export const WHATSAPP_SALES = '593984056660';

/** ⚠️ Precios de referencia: ajústalos a tu estrategia comercial antes de publicar. */
export const PLANS = [
  {
    id: 'free',
    name: 'Inicio',
    price: '0',
    period: 'para siempre',
    description: 'Para empezar a recibir reservas online hoy mismo.',
    features: ['1 profesional', 'Página pública de reservas', 'Agenda y recordatorios por correo', 'Métricas básicas'],
    cta: 'Crear mi negocio gratis',
    highlight: false,
  },
  {
    id: 'pro',
    name: 'Profesional',
    price: '19',
    period: 'al mes',
    description: 'Para negocios con equipo que quieren llenar su agenda.',
    features: ['Hasta 5 profesionales', 'Cobros y abonos con PayPhone', 'Facturación electrónica SRI', 'Métricas avanzadas y exportación', 'Soporte por WhatsApp'],
    cta: 'Empezar con Profesional',
    highlight: true,
  },
  {
    id: 'premium',
    name: 'Premium',
    price: '39',
    period: 'al mes',
    description: 'Para centros con varias áreas y alto volumen.',
    features: ['Profesionales ilimitados', 'Todo lo de Profesional', 'Varias sucursales', 'Acompañamiento en la configuración', 'Prioridad en soporte'],
    cta: 'Hablar con un asesor',
    highlight: false,
  },
];

export const INDUSTRIES = [
  'Barberías', 'Peluquerías', 'Spas', 'Centros de estética', 'Clínicas', 'Odontología',
  'Fisioterapia', 'Psicología', 'Veterinarias', 'Estudios de tatuaje', 'Uñas y pestañas', 'Consultorios',
];

export const FAQS = [
  { q: '¿Necesito saber de tecnología?', a: 'No. Creas tu negocio en minutos, agregas tus servicios y profesionales, y compartes tu enlace por WhatsApp o Instagram.' },
  { q: '¿Cómo recibo los pagos?', a: 'Conectas tu cuenta de PayPhone Business. Los pagos con tarjeta o con la app PayPhone llegan directamente a tu cuenta; AgendaEC nunca retiene tu dinero.' },
  { q: '¿Qué pasa si un cliente no paga el abono?', a: 'El horario queda apartado unos minutos. Si no se completa el pago, se libera automáticamente para otro cliente.' },
  { q: '¿Puedo emitir facturas electrónicas del SRI?', a: 'Sí. Cargas tu firma electrónica y AgendaEC emite y envía al SRI la factura de cada cita atendida. Además calcula tu declaración de IVA y te recuerda la fecha de vencimiento.' },
  { q: '¿Puedo seguir agendando citas por teléfono?', a: 'Sí. Desde tu panel registras citas manuales y el sistema igual evita que se crucen con las reservas online.' },
  { q: '¿Mis clientes pueden cancelar?', a: 'Sí, dentro del plazo que tú definas (por ejemplo, hasta 12 horas antes). Después de ese plazo deben contactarte.' },
  { q: '¿Mis datos están seguros?', a: 'Cada negocio solo ve su propia información, los accesos están protegidos por roles y las credenciales de pago y de firma electrónica se guardan cifradas.' },
];

export const LANDING_SEO = {
  title: 'Software de reservas online y agenda para negocios en Ecuador | AgendaEC',
  description:
    'Agenda online 24/7 para tu negocio en Ecuador: reservas sin choques de horario, cobros con PayPhone, facturación electrónica SRI y métricas. Empieza gratis.',
};

export const HOME_SEO = {
  title: 'AgendaEC · Reserva citas online en barberías, spas y consultorios de Ecuador',
  description:
    'Reserva tu cita online en barberías, spas, clínicas y consultorios de Ecuador: horarios en tiempo real, pago seguro y confirmación inmediata.',
};

export const DEFAULT_OG_IMAGE =
  'https://images.unsplash.com/photo-1560066984-138dadb4c035?w=1200&h=630&fit=crop&auto=format&q=80';
