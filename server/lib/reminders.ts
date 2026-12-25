import { env } from '../env.js';
import { appointmentReminderEmail, sendMail } from './email.js';
import { getAdminClient } from './supabase.js';

/** Fecha de mañana en Ecuador (UTC-5, sin horario de verano). */
export const tomorrowEcuador = (now = Date.now()) => new Date(now - 5 * 3600_000 + 86400_000).toISOString().slice(0, 10);

/**
 * Tarea diaria: recuerda por correo a cada cliente su cita de mañana (una sola vez).
 * Las reservas manuales de personas sin cuenta quedan a nombre de alguien del equipo: esas no se envían.
 */
export async function runAppointmentReminders() {
  const admin = getAdminClient();
  const report = { sent: 0, skipped: 0, errors: [] as string[] };
  const { data, error } = await admin
    .from('appointments')
    .select(`id, business_id, client_id, appointment_date, start_time, status, amount_paid,
      client:profiles!appointments_client_id_fkey(email, full_name),
      service:services(name), professional:professionals(name),
      business:businesses(name, phone, cancellation_hours), branch:branches(name, address, phone)`)
    .eq('appointment_date', tomorrowEcuador())
    .in('status', ['reserved', 'pending'])
    .is('reminder_sent_at', null)
    .order('start_time')
    .limit(300);
  if (error) throw error;
  const appointments = (data || []) as any[];
  if (!appointments.length) return report;

  const { data: members } = await admin
    .from('business_members')
    .select('business_id, user_id')
    .in('business_id', Array.from(new Set(appointments.map((a) => a.business_id))));
  const staff = new Set((members || []).map((m) => `${m.business_id}:${m.user_id}`));

  const sendOne = async (apt: any) => {
    if (!apt.client?.email || staff.has(`${apt.business_id}:${apt.client_id}`)) {
      report.skipped += 1;
      return;
    }
    // Se marca antes de enviar: si dos tareas coinciden, solo una envía el correo
    const { data: claimed } = await admin
      .from('appointments')
      .update({ reminder_sent_at: new Date().toISOString() })
      .eq('id', apt.id)
      .is('reminder_sent_at', null)
      .select('id');
    if (!claimed?.length) return;
    try {
      const mail = appointmentReminderEmail({
        clientName: apt.client.full_name || 'Cliente',
        businessName: apt.business?.name || 'el negocio',
        serviceName: apt.service?.name || 'Servicio',
        professionalName: apt.professional?.name || 'Profesional',
        date: apt.appointment_date,
        startTime: String(apt.start_time || ''),
        address: apt.branch?.address || '',
        phone: apt.branch?.phone || apt.business?.phone || '',
        pending: apt.status === 'pending',
        cancellationHours: Number(apt.business?.cancellation_hours) || 0,
        url: `${env.appUrl}/my-appointments`,
      });
      await sendMail([apt.client.email], mail.subject, mail.html);
      report.sent += 1;
    } catch (err: any) {
      await admin.from('appointments').update({ reminder_sent_at: null }).eq('id', apt.id);
      report.errors.push(`${apt.id}: ${err.message || err}`);
    }
  };
  // De cinco en cinco, para no agotar el tiempo de la función ni saturar el correo
  for (let i = 0; i < appointments.length; i += 5) await Promise.all(appointments.slice(i, i + 5).map(sendOne));
  return report;
}
