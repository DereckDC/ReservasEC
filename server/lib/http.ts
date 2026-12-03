import type { NextFunction, Request, Response } from 'express';

/** Error con código HTTP que se devuelve tal cual al cliente. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

/** Envuelve un handler async para que los errores lleguen al middleware de errores. */
export const asyncHandler = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res, next).catch(next);
};

export function errorMiddleware(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ success: false, error: err.message });
    return;
  }
  console.error('[api] Error no controlado:', err);
  res.status(500).json({ success: false, error: 'Error interno del servidor' });
}

/** Límite de frecuencia simple en memoria (por IP y clave). Suficiente para formularios públicos. */
export function rateLimit(options: { windowMs: number; max: number; key: string }) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, _res: Response, next: NextFunction) => {
    const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || req.ip || 'unknown';
    const id = `${options.key}:${ip}`;
    const now = Date.now();
    const entry = hits.get(id);
    if (!entry || entry.resetAt < now) {
      hits.set(id, { count: 1, resetAt: now + options.windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > options.max) {
      return next(new HttpError(429, 'Demasiadas solicitudes. Intenta nuevamente en unos minutos.'));
    }
    next();
  };
}

export function requireString(value: unknown, field: string, { min = 1, max = 500 } = {}): string {
  if (typeof value !== 'string') throw new HttpError(400, `El campo "${field}" es obligatorio`);
  const trimmed = value.trim();
  if (trimmed.length < min) throw new HttpError(400, `El campo "${field}" es obligatorio`);
  if (trimmed.length > max) throw new HttpError(400, `El campo "${field}" es demasiado largo`);
  return trimmed;
}

export function optionalString(value: unknown, field: string, max = 500): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new HttpError(400, `El campo "${field}" no es válido`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new HttpError(400, `El campo "${field}" es demasiado largo`);
  return trimmed || null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function requireUuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID_RE.test(value)) throw new HttpError(400, `El campo "${field}" no es válido`);
  return value;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function requireEmail(value: unknown, field = 'email'): string {
  const email = requireString(value, field, { min: 5, max: 160 }).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, 'El correo electrónico no es válido');
  return email;
}
