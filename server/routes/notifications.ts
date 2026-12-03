import { Router } from 'express';
import { appointmentEmail, sendMail, welcomeEmail } from '../lib/email.js';
import { asyncHandler, HttpError, rateLimit, requireUuid } from '../lib/http.js';
import { getAdminClient, getBusinessAdminEmails, isBusinessStaff, requireUser } from '../lib/supabase.js';

/** Carga una cita con todo lo necesario para el correo (con service_role). */
export async function loadAppointmentForEmail(appointmentId: string) {
  const { data, error } = await getAdminClient()
    .from('appointments')
    .select(`
      id, business_id, client_id, appointment_date, start_time, status, notes, price_at_booking, payment_status,
      client:profiles!appointments_client_id_fkey(email, full_name),
      service:services(name, price),
      professional:professionals(name),
      business:businesses(name)
    `)
    .eq('id', appointmentId)
    .maybeSingle();
  if (error) throw error;
  return data as any;
}

/** Envía la notificación de una cita al cliente y a los administradores del negocio. */
export async function notifyAppointment(appointmentId: string, event: 'created' | 'status' | 'paid') {
  const apt = await loadAppointmentForEmail(appointmentId);
  if (!apt) return 'log';
  const { subject, html } = appointmentEmail(
    {
      clientName: apt.client?.full_name || 'Cliente',
      clientEmail: apt.client?.email || '',
      businessName: apt.business?.name || 'Negocio',
      serviceName: apt.service?.name || 'Servicio',
      professionalName: apt.professional?.name || 'Profesional',
      date: apt.appointment_date,
      startTime: String(apt.start_time || ''),
      price: apt.price_at_booking ?? apt.service?.price ?? 0,
      status: apt.status,
      notes: apt.notes,
      paymentStatus: apt.payment_status,
    },
    event,
  );
  const adminEmails = await getBusinessAdminEmails(apt.business_id);
  return sendMail([apt.client?.email, ...adminEmails].filter(Boolean), subject, html);
}

export const notificationsRouter = Router();

const notifyLimiter = rateLimit({ windowMs: 60_000, max: 30, key: 'notify' });

// Notificación de cita: solo el cliente de la cita o el personal del negocio pueden dispararla.
const handleAppointmentNotification = asyncHandler(async (req, res) => {
  const user = await requireUser(req);
  const appointmentId = requireUuid(req.body?.appointmentId, 'appointmentId');
  const event = req.body?.event === 'status' || req.body?.statusUpdate ? 'status' : 'created';

  const apt = await loadAppointmentForEmail(appointmentId);
  if (!apt) throw new HttpError(404, 'Cita no encontrada');
  const allowed = apt.client_id === user.id || (await isBusinessStaff(user.id, apt.business_id));
  if (!allowed) throw new HttpError(403, 'No autorizado');

  const method = await notifyAppointment(appointmentId, event);
  res.json({ success: true, method });
});

// Bienvenida: solo al correo del propio usuario autenticado.
const handleWelcome = asyncHandler(async (req, res) => {
  const user = await requireUser(req);
  const { data: profile } = await getAdminClient().from('profiles').select('full_name, email').eq('id', user.id).maybeSingle();
  const email = profile?.email || user.email;
  if (!email) throw new HttpError(400, 'El usuario no tiene correo');
  const { subject, html } = welcomeEmail(profile?.full_name || email.split('@')[0], email);
  const method = await sendMail([email], subject, html);
  res.json({ success: true, method });
});

notificationsRouter.post('/notify/appointment', notifyLimiter, handleAppointmentNotification);
notificationsRouter.post('/notify/welcome', notifyLimiter, handleWelcome);
// Rutas antiguas (compatibilidad)
notificationsRouter.post('/notify-appointment', notifyLimiter, handleAppointmentNotification);
notificationsRouter.post('/notify-welcome', notifyLimiter, handleWelcome);
