import { Router } from 'express';
import { env } from '../env.js';
import { isMailConfigured, passwordRecoveryEmail, sendMail } from '../lib/email.js';
import { asyncHandler, HttpError, rateLimit, requireEmail } from '../lib/http.js';
import { getAdminClient } from '../lib/supabase.js';

export const authRouter = Router();

const lastSent = new Map<string, number>();

/**
 * Olvidé mi contraseña: envía un enlace de un solo uso con el correo de ReservasEC.
 * La respuesta es siempre la misma para no revelar qué correos tienen cuenta.
 */
authRouter.post(
  '/auth/recover',
  rateLimit({ windowMs: 15 * 60_000, max: 5, key: 'recover' }),
  asyncHandler(async (req, res) => {
    const email = requireEmail(req.body?.email);
    if (env.isProduction && !isMailConfigured()) {
      throw new HttpError(503, 'No podemos enviar correos en este momento. Intenta más tarde.');
    }
    // Un correo por minuto a cada dirección
    const now = Date.now();
    if (now - (lastSent.get(email) || 0) > 60_000) {
      if (lastSent.size > 5000) lastSent.clear();
      lastSent.set(email, now);
      const { data, error } = await getAdminClient().auth.admin.generateLink({ type: 'recovery', email });
      const token = data?.properties?.hashed_token;
      if (token) {
        // El token va tras "#": no llega a los registros del servidor ni se gasta si el correo previsualiza el enlace
        const mail = passwordRecoveryEmail(`${env.appUrl}/restablecer#token=${encodeURIComponent(token)}`);
        await sendMail([email], mail.subject, mail.html);
      } else if (error && error.status !== 404 && error.code !== 'user_not_found') {
        console.warn('[auth] no se pudo generar el enlace de recuperación:', error.code || error.status);
      }
    }
    res.json({ success: true });
  }),
);
