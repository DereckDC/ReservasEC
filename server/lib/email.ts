import nodemailer, { type Transporter } from 'nodemailer';
import { env } from '../env.js';

/** Escapa texto para insertarlo de forma segura en HTML (evita inyección en los correos). */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

let transporter: Transporter | null | undefined;

function getTransporter(): Transporter | null {
  if (transporter !== undefined) return transporter;
  if (!env.smtp.user || !env.smtp.pass) {
    transporter = null;
    return null;
  }
  transporter = nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port !== 587,
    auth: { user: env.smtp.user, pass: env.smtp.pass },
  });
  return transporter;
}

/** ¿Hay credenciales SMTP? Sin ellas los correos solo se registran en la consola. */
export const isMailConfigured = () => getTransporter() !== null;

export interface MailAttachment {
  filename: string;
  content: string | Buffer;
  contentType?: string;
}

export async function sendMail(
  to: string[],
  subject: string,
  html: string,
  attachments: MailAttachment[] = [],
): Promise<'smtp' | 'log'> {
  const recipients = Array.from(new Set(to.filter(Boolean)));
  if (recipients.length === 0) return 'log';
  const tx = getTransporter();
  if (!tx) {
    console.log(`[correo:log] Para: ${recipients.join(', ')} | Asunto: ${subject}${attachments.length ? ` | Adjuntos: ${attachments.map((a) => a.filename).join(', ')}` : ''}`);
    return 'log';
  }
  await tx.sendMail({ from: `"ReservasEC" <${env.smtp.user}>`, to: recipients.join(', '), subject, html, attachments });
  return 'smtp';
}

function layout(title: string, body: string): string {
  return `
  <div style="font-family:Arial,sans-serif;line-height:1.6;color:#333;max-width:600px;margin:0 auto;border:1px solid #eee;border-radius:12px;overflow:hidden">
    <div style="background:#0f1115;border-bottom:3px solid #c5a059;padding:24px;text-align:center">
      <h2 style="margin:0;font-size:22px;color:#c5a059;font-style:italic">ReservasEC</h2>
      <p style="margin:4px 0 0;font-size:13px;color:#cbd5e1">${escapeHtml(title)}</p>
    </div>
    <div style="padding:28px;background:#fff">${body}
      <p style="font-size:12px;color:#a0aec0;margin-top:32px;border-top:1px solid #edf2f7;padding-top:14px;text-align:center">
        Correo automático de ReservasEC. Por favor no responder.
      </p>
    </div>
  </div>`;
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente de confirmación',
  awaiting_payment: 'Pendiente de pago',
  reserved: 'Confirmada',
  attended: 'Atendida',
  cancelled: 'Cancelada',
  no_show: 'No asistió',
  expired: 'Expirada',
};

export interface AppointmentEmailData {
  clientName: string;
  clientEmail: string;
  businessName: string;
  serviceName: string;
  professionalName: string;
  date: string;
  startTime: string;
  price: number | string;
  status: string;
  notes?: string | null;
  paymentStatus?: string | null;
}

export function appointmentEmail(data: AppointmentEmailData, event: 'created' | 'status' | 'paid') {
  const statusLabel = STATUS_LABELS[data.status] || data.status;
  const subject =
    event === 'paid'
      ? `Pago recibido · ${data.serviceName} en ${data.businessName}`
      : event === 'status'
        ? `Tu cita en ${data.businessName}: ${statusLabel}`
        : `Nueva cita: ${data.serviceName} en ${data.businessName}`;
  const cancelled = data.status === 'cancelled' || data.status === 'expired';
  const rows: [string, string][] = [
    ['Establecimiento', data.businessName],
    ['Cliente', `${data.clientName} (${data.clientEmail})`],
    ['Servicio', `${data.serviceName} ($${Number(data.price).toFixed(2)})`],
    ['Profesional', data.professionalName],
    ['Fecha', data.date],
    ['Hora', data.startTime.slice(0, 5)],
  ];
  if (data.notes) rows.push(['Notas', data.notes]);
  const html = layout(
    'Notificación de cita',
    `
    <p style="font-size:15px;margin-top:0">Hola,</p>
    <p style="font-size:14px;color:#4a5568">Estos son los detalles de la cita:</p>
    <table style="width:100%;font-size:14px;border-collapse:collapse;background:#f8fafc;border-left:4px solid #c5a059">
      ${rows.map(([k, v]) => `<tr><td style="padding:6px 12px;color:#718096;width:140px">${escapeHtml(k)}</td><td style="padding:6px 12px;color:#2d3748"><strong>${escapeHtml(v)}</strong></td></tr>`).join('')}
    </table>
    <p style="margin-top:18px;font-size:14px">Estado:
      <span style="background:${cancelled ? '#fecaca' : '#dcfce7'};color:${cancelled ? '#991b1b' : '#166534'};padding:4px 10px;border-radius:9999px;font-weight:bold;font-size:12px">${escapeHtml(statusLabel)}</span>
    </p>`,
  );
  return { subject, html };
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Guayaquil' });

/** Comprobante del pago del plan de un negocio. */
export function subscriptionReceiptEmail(data: {
  businessName: string;
  planName: string;
  cycleLabel: string;
  extraProfessionals: number;
  amount: number;
  periodEnd: string;
  authorizationCode?: string | null;
  card?: string | null;
}) {
  const rows: [string, string][] = [
    ['Negocio', data.businessName],
    ['Plan', `${data.planName} (${data.cycleLabel})`],
  ];
  if (data.extraProfessionals > 0) rows.push(['Profesionales adicionales', String(data.extraProfessionals)]);
  rows.push(['Total pagado', `$${data.amount.toFixed(2)} (IVA incluido)`], ['Plan pagado hasta', fmtDate(data.periodEnd)]);
  if (data.authorizationCode) rows.push(['Autorización', data.authorizationCode]);
  if (data.card) rows.push(['Tarjeta', data.card]);
  return {
    subject: `Pago recibido · Plan ${data.planName} de ReservasEC`,
    html: layout(
      'Comprobante de pago de tu plan',
      `<p style="font-size:15px;margin-top:0">¡Gracias! Tu plan quedó activo.</p>
       <table style="width:100%;font-size:14px;border-collapse:collapse;background:#f8fafc;border-left:4px solid #c5a059">
         ${rows.map(([k, v]) => `<tr><td style="padding:6px 12px;color:#718096;width:190px">${escapeHtml(k)}</td><td style="padding:6px 12px;color:#2d3748"><strong>${escapeHtml(v)}</strong></td></tr>`).join('')}
       </table>
       <p style="font-size:13px;color:#4a5568">Puedes ver el historial de pagos en tu panel, en <strong>Mi Plan</strong>.</p>`,
    ),
  };
}

const button = (url: string, label: string) =>
  `<p style="text-align:center;margin:24px 0"><a href="${escapeHtml(url)}" style="background:#c5a059;color:#0f1115;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block">${escapeHtml(label)}</a></p>`;

/** Aviso de que la prueba gratuita está por terminar. */
export function trialEndingEmail(data: { businessName: string; trialEnd: string; daysLeft: number; url: string }) {
  const when = data.daysLeft > 1 ? `termina en ${data.daysLeft} días` : data.daysLeft === 1 ? 'termina mañana' : 'termina hoy';
  return {
    subject: `Tu prueba gratuita de ReservasEC ${when}`,
    html: layout(
      'Fin de tu prueba gratuita',
      `<p style="font-size:15px;margin-top:0">Hola,</p>
       <p style="font-size:14px;color:#4a5568">La prueba gratuita de <strong>${escapeHtml(data.businessName)}</strong> ${when} (${escapeHtml(fmtDate(data.trialEnd))}).
       Desde ese momento tu página deja de mostrarse y de recibir reservas en línea, hasta que elijas un plan.</p>
       <p style="font-size:14px;color:#4a5568">Tus citas, clientes y servicios se conservan. Puedes elegir tu plan en <strong>Mi Plan</strong>.</p>
       ${button(data.url, 'Elegir mi plan')}`,
    ),
  };
}

/** Recordatorio al cliente, el día anterior a su cita. */
export function appointmentReminderEmail(data: {
  clientName: string;
  businessName: string;
  serviceName: string;
  professionalName: string;
  date: string;
  startTime: string;
  address: string;
  phone: string;
  pending: boolean;
  cancellationHours: number;
  url: string;
}) {
  const [y, m, d] = data.date.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Guayaquil' });
  const time = data.startTime.slice(0, 5);
  const rows: [string, string][] = [
    ['Servicio', data.serviceName],
    ['Profesional', data.professionalName],
    ['Fecha', day],
    ['Hora', time],
  ];
  if (data.address) rows.push(['Dirección', data.address]);
  if (data.phone) rows.push(['Teléfono', data.phone]);
  return {
    subject: `Recordatorio: mañana a las ${time} en ${data.businessName}`,
    html: layout(
      'Recordatorio de tu cita',
      `<p style="font-size:15px;margin-top:0">Hola <strong>${escapeHtml(data.clientName)}</strong>,</p>
       <p style="font-size:14px;color:#4a5568">Mañana tienes una cita en <strong>${escapeHtml(data.businessName)}</strong>${data.pending ? ' (el negocio aún debe confirmarla)' : ''}:</p>
       <table style="width:100%;font-size:14px;border-collapse:collapse;background:#f8fafc;border-left:4px solid #c5a059">
         ${rows.map(([k, v]) => `<tr><td style="padding:6px 12px;color:#718096;width:140px">${escapeHtml(k)}</td><td style="padding:6px 12px;color:#2d3748"><strong>${escapeHtml(v)}</strong></td></tr>`).join('')}
       </table>
       <p style="font-size:13px;color:#4a5568;margin-top:16px">${data.cancellationHours > 0 ? `Puedes cancelar en línea hasta ${data.cancellationHours} h antes; después, contacta al negocio.` : 'Si no puedes asistir, cancela para liberar el horario.'}</p>
       ${button(data.url, 'Ver mis reservas')}`,
    ),
  };
}

/** Enlace para crear una contraseña nueva. */
export function passwordRecoveryEmail(url: string) {
  return {
    subject: 'Crea una contraseña nueva en ReservasEC',
    html: layout(
      'Recuperar tu cuenta',
      `<p style="font-size:15px;margin-top:0">Hola,</p>
       <p style="font-size:14px;color:#4a5568">Recibimos un pedido para cambiar la contraseña de tu cuenta. El enlace sirve una sola vez y vence en una hora.</p>
       ${button(url, 'Crear contraseña nueva')}
       <p style="font-size:13px;color:#4a5568">Si no fuiste tú, ignora este correo: tu contraseña no cambia.</p>`,
    ),
  };
}

/** Aviso al negocio: PayPhone aprobó un cobro que no coincide con lo esperado. */
export function paymentReviewEmail(data: { reference: string; expected: number; received: number }) {
  return {
    subject: 'Revisa un pago de PayPhone que no coincide',
    html: layout(
      'Pago por revisar',
      `<p style="font-size:14px;margin-top:0;color:#4a5568">PayPhone aprobó un cobro de <strong>$${data.received.toFixed(2)}</strong>, pero se esperaba <strong>$${data.expected.toFixed(2)}</strong>.
       La cita no se confirmó automáticamente. Busca la transacción <strong>${escapeHtml(data.reference)}</strong> en PayPhone Business y decide si la aceptas o la reembolsas.</p>`,
    ),
  };
}

/** Aviso de que el plan está por vencer o ya venció. */
export function subscriptionReminderEmail(data: { businessName: string; planName: string; periodEnd: string; daysLeft: number; url: string }) {
  const when =
    data.daysLeft > 1 ? `vence en ${data.daysLeft} días` : data.daysLeft === 1 ? 'vence mañana' : data.daysLeft === 0 ? 'vence hoy' : 'ya venció';
  return {
    subject: `Tu plan ${data.planName} de ReservasEC ${when}`,
    html: layout(
      'Renovación de tu plan',
      `<p style="font-size:15px;margin-top:0">Hola,</p>
       <p style="font-size:14px;color:#4a5568">El plan <strong>${escapeHtml(data.planName)}</strong> de <strong>${escapeHtml(data.businessName)}</strong> ${when} (${escapeHtml(fmtDate(data.periodEnd))}).
       Tienes 3 días de gracia después del vencimiento; luego tu página deja de recibir reservas en línea hasta que renueves.</p>
       <p style="text-align:center;margin:24px 0"><a href="${escapeHtml(data.url)}" style="background:#c5a059;color:#0f1115;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:8px;display:inline-block">Renovar mi plan</a></p>`,
    ),
  };
}

export function welcomeEmail(name: string, email: string) {
  return {
    subject: '¡Bienvenido a ReservasEC!',
    html: layout(
      'Tu cuenta está lista',
      `<p style="font-size:15px;margin-top:0">Hola <strong>${escapeHtml(name)}</strong>,</p>
       <p style="font-size:14px;color:#4a5568">Tu cuenta <strong>${escapeHtml(email)}</strong> ya puede reservar citas en los negocios de ReservasEC. Te avisaremos por este medio ante cada confirmación o cambio.</p>`,
    ),
  };
}

export function leadEmail(lead: Record<string, string | null>) {
  return {
    subject: `Nuevo interesado: ${lead.business_name}`,
    html: layout(
      'Nuevo lead desde la landing',
      `<table style="width:100%;font-size:14px">${Object.entries(lead)
        .map(([k, v]) => `<tr><td style="padding:4px 8px;color:#718096">${escapeHtml(k)}</td><td style="padding:4px 8px">${escapeHtml(v ?? '')}</td></tr>`)
        .join('')}</table>`,
    ),
  };
}
