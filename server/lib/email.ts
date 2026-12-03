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
