import { Router } from 'express';
import { asyncHandler, HttpError, rateLimit, requireUuid } from '../lib/http.js';
import { getAdminClient, isSuperadmin, requireUser } from '../lib/supabase.js';

export const usersRouter = Router();

/**
 * El súper administrador asigna la contraseña de un usuario (p. ej. cuentas creadas sin contraseña).
 * La contraseña la escribe el súper administrador en el panel; nunca se guarda en texto plano.
 */
usersRouter.post(
  '/admin/users/:userId/password',
  rateLimit({ windowMs: 10 * 60_000, max: 20, key: 'set-password' }),
  asyncHandler(async (req, res) => {
    const user = await requireUser(req);
    if (!(await isSuperadmin(user.id))) throw new HttpError(403, 'Solo el súper administrador puede asignar contraseñas');

    const userId = requireUuid(req.params.userId, 'userId');
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8) throw new HttpError(400, 'La contraseña debe tener al menos 8 caracteres');
    if (password.length > 72) throw new HttpError(400, 'La contraseña no puede superar 72 caracteres');
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      throw new HttpError(400, 'La contraseña debe combinar letras y números');
    }

    const { error } = await getAdminClient().auth.admin.updateUserById(userId, { password, email_confirm: true });
    if (error) throw new HttpError(400, `No se pudo asignar la contraseña: ${error.message}`);
    console.log(`[usuarios] contraseña asignada a ${userId} por ${user.id}`);
    res.json({ success: true });
  }),
);
