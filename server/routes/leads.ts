import { Router } from 'express';
import { env } from '../env.js';
import { leadEmail, sendMail } from '../lib/email.js';
import { asyncHandler, optionalString, rateLimit, requireEmail, requireString } from '../lib/http.js';
import { getAdminClient } from '../lib/supabase.js';

export const leadsRouter = Router();

leadsRouter.post(
  '/leads',
  rateLimit({ windowMs: 10 * 60_000, max: 5, key: 'leads' }),
  asyncHandler(async (req, res) => {
    const body = req.body || {};
    // Honeypot anti-bots: los humanos no ven ni llenan este campo
    if (typeof body.website === 'string' && body.website.trim() !== '') {
      res.json({ success: true });
      return;
    }
    const lead = {
      business_name: requireString(body.business_name, 'business_name', { min: 2, max: 120 }),
      contact_name: requireString(body.contact_name, 'contact_name', { min: 2, max: 120 }),
      email: requireEmail(body.email),
      phone: optionalString(body.phone, 'phone', 40),
      city: optionalString(body.city, 'city', 80),
      category: optionalString(body.category, 'category', 80),
      message: optionalString(body.message, 'message', 2000),
      source: 'landing',
    };
    const { error } = await getAdminClient().from('leads').insert(lead);
    if (error) throw error;

    if (env.leadsNotifyEmail) {
      const { subject, html } = leadEmail(lead);
      sendMail([env.leadsNotifyEmail], subject, html).catch((e) => console.warn('[leads] correo no enviado:', e));
    }
    res.json({ success: true });
  }),
);
