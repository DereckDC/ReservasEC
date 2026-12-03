import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { Request } from 'express';
import { env } from '../env.js';
import { HttpError } from './http.js';

let adminClient: SupabaseClient | null = null;

/** Cliente con service_role: SOLO para uso en el servidor. Nunca exponer al navegador. */
export function getAdminClient(): SupabaseClient {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    throw new HttpError(503, 'El servidor no tiene configurado SUPABASE_SERVICE_ROLE_KEY. Revisa el archivo .env.');
  }
  if (!adminClient) {
    adminClient = createClient(env.supabaseUrl, env.supabaseServiceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return adminClient;
}

export function isAdminConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseServiceRoleKey);
}

function bearerToken(req: Request): string | null {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  return token;
}

/** Valida el JWT de Supabase del usuario que hace la petición. */
export async function getRequestUser(req: Request): Promise<User | null> {
  const token = bearerToken(req);
  if (!token) return null;
  const { data, error } = await getAdminClient().auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function requireUser(req: Request): Promise<User> {
  const user = await getRequestUser(req);
  if (!user) throw new HttpError(401, 'Debes iniciar sesión');
  return user;
}

export async function isSuperadmin(userId: string): Promise<boolean> {
  const { data } = await getAdminClient().from('profiles').select('role').eq('id', userId).maybeSingle();
  return data?.role === 'superadmin';
}

export async function getMembershipRole(userId: string, businessId: string): Promise<string | null> {
  const { data } = await getAdminClient()
    .from('business_members')
    .select('role')
    .eq('business_id', businessId)
    .eq('user_id', userId)
    .maybeSingle();
  return data?.role ?? null;
}

export async function isBusinessAdmin(userId: string, businessId: string): Promise<boolean> {
  if (await isSuperadmin(userId)) return true;
  const role = await getMembershipRole(userId, businessId);
  return role === 'owner' || role === 'admin';
}

export async function isBusinessStaff(userId: string, businessId: string): Promise<boolean> {
  if (await isSuperadmin(userId)) return true;
  return (await getMembershipRole(userId, businessId)) !== null;
}

/** Correos de los administradores (owner/admin) de un negocio. */
export async function getBusinessAdminEmails(businessId: string): Promise<string[]> {
  const { data } = await getAdminClient()
    .from('business_members')
    .select('role, profile:profiles(email)')
    .eq('business_id', businessId)
    .in('role', ['owner', 'admin']);
  return (data || [])
    .map((row: any) => row.profile?.email as string | undefined)
    .filter((email): email is string => Boolean(email));
}
