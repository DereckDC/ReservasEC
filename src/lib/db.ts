import { createClient } from '@supabase/supabase-js';
import {
  Business, Profile, Service, Category, Professional, Appointment, Review, ClientHistoryRecord, UserRole,
  BusinessMember, BusinessMetrics, PlatformMetrics, Payment, PaymentSettings, PaymentSummary, SubscriptionOverview, PlatformBillingOverview, PlatformBillingSettings, SubscriptionPaymentSummary, PlanBillingCycle, BusinessClosure, Lead,
  TaxSettings, ElectronicInvoice, InvoiceResult, BuyerData, TaxDeclaration,
  Branch, BranchService, ProfessionalSchedule, PlanLimits
} from '../types';

// Obtener las credenciales de Supabase de las variables de entorno
let rawSupabaseUrl = ((import.meta as any).env?.VITE_SUPABASE_URL || '').trim();
if (rawSupabaseUrl.endsWith('/rest/v1/')) {
  rawSupabaseUrl = rawSupabaseUrl.substring(0, rawSupabaseUrl.length - 9);
} else if (rawSupabaseUrl.endsWith('/rest/v1')) {
  rawSupabaseUrl = rawSupabaseUrl.substring(0, rawSupabaseUrl.length - 8);
}
if (rawSupabaseUrl.endsWith('/')) {
  rawSupabaseUrl = rawSupabaseUrl.substring(0, rawSupabaseUrl.length - 1);
}

export const supabaseUrl = rawSupabaseUrl;
export const supabaseAnonKey = ((import.meta as any).env?.VITE_SUPABASE_ANON_KEY || '').trim();

// Configuración de Supabase
export const isSupabaseConfigured = Boolean(
  supabaseUrl && 
  supabaseAnonKey && 
  (supabaseUrl.startsWith('http://') || supabaseUrl.startsWith('https://'))
);

export const supabase = isSupabaseConfigured 
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false
      }
    }) 
  : null;

// Limpiar de forma definitiva cualquier dato semilla residual almacenado en localStorage
if (typeof window !== 'undefined') {
  const seedKeys = [
    'db_categories',
    'db_businesses',
    'db_services',
    'db_professionals',
    'db_profiles',
    'db_reviews',
    'db_appointments',
    'db_client_histories'
  ];
  seedKeys.forEach(k => {
    try {
      localStorage.removeItem(k);
    } catch (_) {}
  });
}

export const isValidUUID = (id: any): boolean => {
  if (typeof id !== 'string') return false;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(id);
};

export const formatErrorMessage = (err: any): string => {
  if (!err) return 'Error desconocido';
  const msg = typeof err === 'string' ? err : err.message || err.error_description || String(err);
  if (
    msg.toLowerCase().includes('failed to fetch') || 
    msg.toLowerCase().includes('fetch failed') || 
    msg.toLowerCase().includes('networkerror') ||
    msg.toLowerCase().includes('could not resolve host')
  ) {
    return 'No se pudo conectar con el servidor de Supabase. Verifica que el proyecto esté activo en el panel de Supabase.';
  }
  return msg;
};

/** Llama a la API del servidor (/api/*) enviando el JWT del usuario si hay sesión. */
export async function apiFetch<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const send = (token?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(path, {
      method: options.method || (options.body ? 'POST' : 'GET'),
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  };
  let token: string | undefined;
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    token = data.session?.access_token;
  }
  let response = await send(token);
  // La sesión guardada puede seguir "vigente" en el navegador pero estar revocada en el servidor
  // (cambio de contraseña, cierre de sesión en otro dispositivo): se renueva una vez y se reintenta.
  if (response.status === 401 && token && supabase) {
    const { data, error } = await supabase.auth.refreshSession();
    if (error || !data.session) {
      await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      throw new Error('Tu sesión expiró. Vuelve a ingresar para continuar.');
    }
    response = await send(data.session.access_token);
  }
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error || `Error ${response.status} en el servidor`);
  }
  return payload as T;
}

// Notificación por correo en segundo plano (requiere sesión; el servidor valida permisos)
const safeNotifyAppointment = async (payload: { appointmentId: string; event?: 'created' | 'status' }) => {
  try {
    await apiFetch('/api/notify/appointment', { body: payload });
  } catch (e) {
    console.warn('[ReservasEC] Notificación de cita no enviada:', e);
  }
};

/** Postgres devuelve TIME como "HH:MM:SS"; la interfaz usa "HH:MM". */
const hhmm = (value: any): string => (typeof value === 'string' ? value.slice(0, 5) : value);

const normalizeProfessional = (p: any): Professional => ({
  ...p,
  work_start_time: hhmm(p.work_start_time),
  work_end_time: hhmm(p.work_end_time),
  break_start: p.break_start ? hhmm(p.break_start) : null,
  break_end: p.break_end ? hhmm(p.break_end) : null,
});

/**
 * Reserva manual de una persona sin cuenta: la cita queda a nombre de quien la creó
 * y los datos reales del cliente van en la nota (ver AdminPanel → handleSaveManualBooking).
 */
export const parseWalkIn = (notes?: string | null) => {
  const match = /^Cliente Manual: (.+) \(([^,()]*), ([^,()]*)\)\./.exec(notes || '');
  if (!match) return null;
  const clean = (value: string) => (/^Sin /.test(value) ? undefined : value.trim() || undefined);
  return { name: match[1].trim(), phone: clean(match[2]), email: clean(match[3]) };
};

const normalizeAppointment = (apt: any): Appointment => {
  const walkIn = apt.source === 'manual' ? parseWalkIn(apt.notes) : null;
  const base = baseAppointment(apt);
  return walkIn
    ? { ...base, client_name: walkIn.name, client_email: walkIn.email, client_phone: walkIn.phone, client_billing: undefined, is_walk_in: true }
    : base;
};

const baseAppointment = (apt: any): Appointment => ({
  ...apt,
  start_time: hhmm(apt.start_time),
  end_time: hhmm(apt.end_time),
  client_name: apt.client?.full_name || apt.client_name,
  client_email: apt.client?.email || apt.client_email,
  client_phone: apt.client?.phone || apt.client_phone,
  client_billing: apt.client
    ? {
        tax_id_type: apt.client.tax_id_type,
        tax_id: apt.client.tax_id,
        billing_name: apt.client.billing_name,
        billing_address: apt.client.billing_address
      }
    : undefined,
  service_name: apt.service?.name || apt.service_name,
  professional_name: apt.professional?.name || apt.professional_name,
  business_name: apt.business?.name || apt.business_name,
  branch_name: apt.branch?.name || apt.branch_name,
});

const normalizeSchedule = (row: any): ProfessionalSchedule => ({
  ...row,
  start_time: hhmm(row.start_time),
  end_time: hhmm(row.end_time),
  break_start: row.break_start ? hhmm(row.break_start) : null,
  break_end: row.break_end ? hhmm(row.break_end) : null,
});

/** Convierte errores de Postgres/RPC en mensajes legibles. */
const rpcError = (error: any): Error => new Error(formatErrorMessage(error?.message ? error : String(error)));

// ==========================================
// CAPA DE ACCESO A DATOS EXCLUSIVA DE SUPABASE (SIN DATOS SEMILLA)
// ==========================================

export const db = {
  // --- CATEGORÍAS ---
  async getCategories(): Promise<Category[]> {
    if (!supabase) return [];
    try {
      const { data, error } = await supabase.from('categories').select('*').order('name');
      if (error) {
        console.error('Error al obtener categorías de Supabase:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Excepción al consultar categorías en Supabase:', err);
      return [];
    }
  },

  async createCategory(category: Omit<Category, 'id' | 'created_at'>): Promise<Category> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = { name: category.name };
    if (category.description) payload.description = category.description;
    const { data, error } = await supabase.from('categories').insert(payload).select().single();
    if (error) throw error;
    return data;
  },

  async deleteCategory(id: string): Promise<void> {
    if (!supabase || !isValidUUID(id)) return;
    const { error } = await supabase.from('categories').delete().eq('id', id);
    if (error) throw error;
  },

  // --- NEGOCIOS ---
  async getBusinesses(): Promise<Business[]> {
    if (!supabase) return [];
    try {
      const { data, error } = await supabase.from('businesses').select('*').order('name');
      if (error) {
        console.error('Error al obtener negocios de Supabase:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Excepción al consultar negocios en Supabase:', err);
      return [];
    }
  },

  async getBusinessBySlug(slug: string): Promise<Business | null> {
    if (!supabase || !slug) return null;
    try {
      const { data, error } = await supabase.from('businesses').select('*').eq('slug', slug).maybeSingle();
      if (error) {
        console.error('Error al obtener negocio por slug en Supabase:', error.message || error);
        return null;
      }
      return data;
    } catch (err) {
      console.error('Excepción al consultar negocio por slug:', err);
      return null;
    }
  },

  async getBusinessById(id: string): Promise<Business | null> {
    if (!supabase || !isValidUUID(id)) return null;
    try {
      const { data, error } = await supabase.from('businesses').select('*').eq('id', id).maybeSingle();
      if (error) {
        console.error('Error al obtener negocio por ID en Supabase:', error.message || error);
        return null;
      }
      return data;
    } catch (err) {
      console.error('Excepción al consultar negocio por ID:', err);
      return null;
    }
  },

  async createBusiness(business: Omit<Business, 'id' | 'created_at'>): Promise<Business> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      name: business.name,
      slug: business.slug,
      description: business.description,
      category: business.category,
      logo_url: business.logo_url || null,
      cover_url: business.cover_url || null,
      phone: business.phone,
      address: business.address,
      gallery_urls: business.gallery_urls || [],
      certificates: business.certificates || [],
      is_visible: business.is_visible !== false,
      google_maps_url: business.google_maps_url || null
    };
    if (business.plan) payload.plan = business.plan;
    if (business.email) payload.email = business.email;
    if (business.whatsapp) payload.whatsapp = business.whatsapp;
    const { data, error } = await supabase.from('businesses').insert(payload).select().single();
    if (error) throw error;
    return data;
  },

  /** Solo superadmin (lo valida el trigger guard_business_admin_fields). */
  async updateSubscription(
    id: string,
    fields: Pick<Business, 'plan' | 'subscription_status' | 'trial_ends_at' | 'current_period_end' | 'max_branches_override' | 'extra_professionals'>
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { error } = await supabase.from('businesses').update(fields).eq('id', id);
    if (error) throw error;
  },

  /** Da más días de prueba (solo superadmin). No toca el plan ni los pagos. */
  async setTrialEnd(id: string, trialEndsAt: string): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase
      .from('businesses')
      .update({ subscription_status: 'trialing', trial_ends_at: trialEndsAt })
      .eq('id', id)
      .select('id');
    if (error) throw rpcError(error);
    if (!data?.length) throw new Error('No se pudo cambiar la prueba de este negocio.');
  },

  async updateBusiness(id: string, business: Partial<Business>): Promise<Business> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {};
    if (business.name !== undefined) payload.name = business.name;
    if (business.slug !== undefined) payload.slug = business.slug;
    if (business.description !== undefined) payload.description = business.description;
    if (business.category !== undefined) payload.category = business.category;
    if (business.logo_url !== undefined) payload.logo_url = business.logo_url;
    if (business.cover_url !== undefined) payload.cover_url = business.cover_url;
    if (business.phone !== undefined) payload.phone = business.phone;
    if (business.address !== undefined) payload.address = business.address;
    if (business.gallery_urls !== undefined) payload.gallery_urls = business.gallery_urls;
    if (business.certificates !== undefined) payload.certificates = business.certificates;
    if (business.is_visible !== undefined) payload.is_visible = business.is_visible;
    if (business.google_maps_url !== undefined) payload.google_maps_url = business.google_maps_url;
    const extraFields: (keyof Business)[] = [
      'email', 'whatsapp', 'timezone', 'slot_interval_minutes', 'buffer_minutes', 'min_advance_minutes',
      'max_advance_days', 'cancellation_hours', 'auto_confirm', 'plan', 'status'
    ];
    extraFields.forEach((field) => {
      if (business[field] !== undefined) payload[field] = business[field];
    });

    const { data, error } = await supabase.from('businesses').update(payload).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  async deleteBusiness(id: string): Promise<void> {
    if (!supabase || !isValidUUID(id)) return;
    const { error } = await supabase.from('businesses').delete().eq('id', id);
    if (error) throw error;
  },

  // --- SERVICIOS ---
  async getServices(businessId?: string): Promise<Service[]> {
    if (!supabase) return [];
    try {
      let query = supabase.from('services').select('*').order('name');
      if (businessId && isValidUUID(businessId)) {
        query = query.eq('business_id', businessId);
      }
      const { data, error } = await query;
      if (error) {
        console.error('Error al obtener servicios de Supabase:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Excepción al consultar servicios en Supabase:', err);
      return [];
    }
  },

  async createService(service: Omit<Service, 'id' | 'created_at'>): Promise<Service> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      business_id: service.business_id,
      name: service.name,
      description: service.description,
      duration_minutes: Number(service.duration_minutes) || 30,
      price: Number(service.price) || 0,
      image_url: service.image_url || null,
      image_urls: service.image_urls || [],
      payment_mode: service.payment_mode || 'none',
      deposit_percent: Number(service.deposit_percent) || 50
    };
    if (service.category_id && isValidUUID(service.category_id)) {
      payload.category_id = service.category_id;
    }
    const { data, error } = await supabase.from('services').insert(payload).select().single();
    if (error) throw error;
    return data;
  },

  async updateService(id: string, service: Partial<Service>): Promise<Service> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {};
    if (service.business_id !== undefined) payload.business_id = service.business_id;
    if (service.name !== undefined) payload.name = service.name;
    if (service.description !== undefined) payload.description = service.description;
    if (service.duration_minutes !== undefined) payload.duration_minutes = Number(service.duration_minutes);
    if (service.price !== undefined) payload.price = Number(service.price);
    if (service.image_url !== undefined) payload.image_url = service.image_url;
    if (service.image_urls !== undefined) payload.image_urls = service.image_urls;
    if (service.payment_mode !== undefined) payload.payment_mode = service.payment_mode;
    if (service.deposit_percent !== undefined) payload.deposit_percent = Number(service.deposit_percent) || 50;
    if (service.category_id !== undefined) {
      payload.category_id = isValidUUID(service.category_id) ? service.category_id : null;
    }
    const { data, error } = await supabase.from('services').update(payload).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  /** Borra el servicio si nunca tuvo citas; si las tuvo, lo archiva y conserva el historial. */
  async removeService(id: string): Promise<'deleted' | 'archived'> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('remove_service', { p_service_id: id });
    if (error) throw rpcError(error);
    return data;
  },

  async restoreService(id: string): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { error } = await supabase.rpc('restore_service', { p_service_id: id });
    if (error) throw rpcError(error);
  },

  // --- PROFESIONALES ---
  async getProfessionals(businessId?: string): Promise<Professional[]> {
    if (!supabase) return [];
    try {
      let query = supabase.from('professionals').select('*').order('name');
      if (businessId && isValidUUID(businessId)) {
        query = query.eq('business_id', businessId);
      }
      const { data, error } = await query;
      if (error) {
        console.error('Error al consultar profesionales de Supabase:', error.message || error);
        return [];
      }
      return (data || []).map(normalizeProfessional);
    } catch (err) {
      console.error('Excepción al consultar profesionales en Supabase:', err);
      return [];
    }
  },

  async createProfessional(professional: Omit<Professional, 'id' | 'created_at'>): Promise<Professional> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      business_id: professional.business_id,
      name: professional.name,
      specialty: professional.specialty,
      email: professional.email || null,
      avatar_url: professional.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=300&auto=format&fit=crop&q=80',
      work_days: professional.work_days || [1, 2, 3, 4, 5],
      work_start_time: professional.work_start_time || '09:00',
      work_end_time: professional.work_end_time || '18:00',
      service_ids: professional.service_ids || [],
      break_start: professional.break_start || null,
      break_end: professional.break_end || null,
      is_active: professional.is_active !== false
    };
    if (professional.user_id && isValidUUID(professional.user_id)) {
      payload.user_id = professional.user_id;
    }
    const { data, error } = await supabase.from('professionals').insert(payload).select().single();
    if (error) throw error;
    return normalizeProfessional(data);
  },

  async updateProfessional(id: string, professional: Partial<Professional>): Promise<Professional> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {};
    if (professional.business_id !== undefined) payload.business_id = professional.business_id;
    if (professional.name !== undefined) payload.name = professional.name;
    if (professional.specialty !== undefined) payload.specialty = professional.specialty;
    if (professional.email !== undefined) payload.email = professional.email;
    if (professional.avatar_url !== undefined) payload.avatar_url = professional.avatar_url;
    if (professional.work_days !== undefined) payload.work_days = professional.work_days;
    if (professional.work_start_time !== undefined) payload.work_start_time = professional.work_start_time;
    if (professional.work_end_time !== undefined) payload.work_end_time = professional.work_end_time;
    if (professional.service_ids !== undefined) payload.service_ids = professional.service_ids;
    if (professional.break_start !== undefined) payload.break_start = professional.break_start || null;
    if (professional.break_end !== undefined) payload.break_end = professional.break_end || null;
    if (professional.is_active !== undefined) payload.is_active = professional.is_active;
    if (professional.user_id !== undefined) {
      payload.user_id = isValidUUID(professional.user_id) ? professional.user_id : null;
    }
    const { data, error } = await supabase.from('professionals').update(payload).eq('id', id).select().single();
    if (error) throw error;
    return normalizeProfessional(data);
  },

  /** Correos del equipo: no son públicos, solo los ve el personal del negocio. */
  async getProfessionalEmails(businessId: string): Promise<Record<string, string>> {
    if (!supabase || !isValidUUID(businessId)) return {};
    const { data, error } = await supabase.from('professional_contacts').select('professional_id, email').eq('business_id', businessId);
    if (error) {
      console.error('Error al consultar correos del equipo:', error.message);
      return {};
    }
    return Object.fromEntries((data || []).map((row: any) => [row.professional_id, row.email]));
  },

  /** Borra al profesional si nunca tuvo citas; si las tuvo, lo desactiva y conserva el historial. */
  async removeProfessional(id: string): Promise<'deleted' | 'archived'> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('remove_professional', { p_professional_id: id });
    if (error) throw rpcError(error);
    return data;
  },

  // --- PERFILES DE USUARIO ---
  async getProfiles(): Promise<Profile[]> {
    if (!supabase) return [];
    try {
      const { data, error } = await supabase.from('profiles').select('*').order('created_at');
      if (error) {
        console.error('Error al consultar perfiles de Supabase:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Excepción al consultar perfiles en Supabase:', err);
      return [];
    }
  },

  async getProfileById(id: string): Promise<Profile | null> {
    if (!supabase || !isValidUUID(id)) return null;
    try {
      const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
      if (error) {
        console.error('Error al consultar perfil en Supabase:', error.message || error);
        return null;
      }
      return data;
    } catch (err) {
      console.error('Excepción al consultar perfil en Supabase:', err);
      return null;
    }
  },

  async createProfile(profile: Profile): Promise<Profile> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      id: profile.id,
      email: profile.email,
      full_name: profile.full_name,
      role: profile.role || 'client'
    };
    if (profile.business_id && isValidUUID(profile.business_id)) {
      payload.business_id = profile.business_id;
    }
    if (profile.phone) payload.phone = profile.phone;
    const { data, error } = await supabase.from('profiles').insert(payload).select().single();
    if (error) throw error;
    return data;
  },

  async updateProfile(id: string, profile: Partial<Profile>): Promise<Profile> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {};
    if (profile.full_name !== undefined) payload.full_name = profile.full_name;
    if (profile.email !== undefined) payload.email = profile.email;
    if (profile.role !== undefined) payload.role = profile.role;
    if (profile.business_id !== undefined) {
      payload.business_id = isValidUUID(profile.business_id) ? profile.business_id : null;
    }
    if (profile.phone !== undefined) payload.phone = profile.phone;
    const { data, error } = await supabase.from('profiles').update(payload).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  /** Cambio global de rol (solo súper administrador). Gestiona las membresías por negocio. */
  async updateProfileRole(id: string, role: UserRole, businessId?: string): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { error } = await supabase.rpc('admin_set_user_role', {
      p_user_id: id,
      p_role: role,
      p_business_id: businessId && isValidUUID(businessId) ? businessId : null
    });
    if (error) throw rpcError(error);
  },

  /** Solo súper administrador: asigna la contraseña de un usuario. */
  async setUserPassword(userId: string, password: string): Promise<void> {
    await apiFetch(`/api/admin/users/${userId}/password`, { body: { password } });
  },

  // --- EQUIPO (MEMBRESÍAS) ---
  async findProfileByEmail(businessId: string, email: string): Promise<Profile | null> {
    if (!supabase) return null;
    const { data, error } = await supabase.rpc('find_profile_by_email', { p_business_id: businessId, p_email: email });
    if (error) throw rpcError(error);
    return (data && data[0]) || null;
  },

  async addBusinessMember(
    businessId: string,
    userId: string,
    role: 'admin' | 'branch_admin' | 'professional' = 'professional',
    branchId?: string | null
  ): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { error } = await supabase.rpc('add_business_member', {
      p_business_id: businessId,
      p_user_id: userId,
      p_role: role,
      p_branch_id: branchId || null
    });
    if (error) throw rpcError(error);
  },

  async removeBusinessMember(businessId: string, userId: string): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { error } = await supabase.rpc('remove_business_member', { p_business_id: businessId, p_user_id: userId });
    if (error) throw rpcError(error);
  },

  async getBusinessMembers(businessId: string): Promise<BusinessMember[]> {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('business_members')
      .select('business_id, user_id, role, branch_id, created_at, profile:profiles(full_name, email)')
      .eq('business_id', businessId);
    if (error) {
      console.error('Error al consultar miembros:', error.message);
      return [];
    }
    return (data || []).map((m: any) => ({
      ...m,
      full_name: m.profile?.full_name,
      email: m.profile?.email
    }));
  },

  /** Autoregistro: el usuario crea su negocio y queda como propietario. */
  async createMyBusiness(input: { name: string; slug: string; category: string; phone: string; address: string; description?: string }): Promise<Business> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('create_my_business', {
      p_name: input.name,
      p_slug: input.slug,
      p_category: input.category,
      p_phone: input.phone,
      p_address: input.address,
      p_description: input.description || null
    });
    if (error) throw rpcError(error);
    return data as Business;
  },

  async deleteProfile(id: string): Promise<void> {
    if (!supabase || !isValidUUID(id)) return;
    const { error } = await supabase.from('profiles').delete().eq('id', id);
    if (error) throw error;
  },

  // --- CITAS (APPOINTMENTS) ---
  async getAppointments(businessId?: string, clientId?: string, professionalId?: string, branchId?: string): Promise<Appointment[]> {
    if (!supabase) return [];
    try {
      let query = supabase.from('appointments').select(`
        *,
        client:profiles!appointments_client_id_fkey(email, full_name, phone, tax_id_type, tax_id, billing_name, billing_address),
        service:services(name, price),
        professional:professionals(name),
        business:businesses(name),
        branch:branches(name)
      `).order('appointment_date', { ascending: false }).order('start_time', { ascending: true });

      if (businessId && isValidUUID(businessId)) {
        query = query.eq('business_id', businessId);
      }
      if (clientId && isValidUUID(clientId)) {
        query = query.eq('client_id', clientId);
      }
      if (professionalId && isValidUUID(professionalId)) {
        query = query.eq('professional_id', professionalId);
      }
      if (branchId && isValidUUID(branchId)) {
        query = query.eq('branch_id', branchId);
      }

      const { data, error } = await query;
      if (error) {
        console.error('Error al consultar citas en Supabase:', error.message || error);
        return [];
      }

      return (data || []).map(normalizeAppointment);
    } catch (err) {
      console.error('Excepción al consultar citas en Supabase:', err);
      return [];
    }
  },

  /** Horarios disponibles calculados en la base de datos (considera TODAS las citas, descansos y feriados). */
  async getAvailableSlots(professionalId: string, serviceId: string, date: string, branchId: string): Promise<string[]> {
    if (!supabase) return [];
    const { data, error } = await supabase.rpc('get_available_slots', {
      p_professional_id: professionalId,
      p_service_id: serviceId,
      p_date: date,
      p_branch_id: branchId
    });
    if (error) throw rpcError(error);
    return (data || []).map((row: { slot_start: string }) => row.slot_start);
  },

  /**
   * Reserva transaccional. La base de datos valida disponibilidad, congela el precio
   * y decide si la cita requiere pago en línea (estado awaiting_payment).
   * Si clientId se envía, solo el personal del negocio puede reservar a nombre de otro.
   */
  async bookAppointment(input: {
    serviceId: string;
    professionalId: string;
    date: string;
    startTime: string;
    branchId: string;
    notes?: string;
    clientId?: string;
  }): Promise<Appointment> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('book_appointment', {
      p_service_id: input.serviceId,
      p_professional_id: input.professionalId,
      p_date: input.date,
      p_start_time: input.startTime,
      p_branch_id: input.branchId,
      p_notes: input.notes || null,
      p_client_id: input.clientId || null
    });
    if (error) throw rpcError(error);
    const apt = normalizeAppointment(data);
    if (apt.status !== 'awaiting_payment') {
      safeNotifyAppointment({ appointmentId: apt.id, event: 'created' });
    }
    return apt;
  },

  /** @deprecated Usa bookAppointment. Se mantiene por compatibilidad. */
  async createAppointment(appointment: Omit<Appointment, 'id' | 'created_at'>): Promise<Appointment> {
    return this.bookAppointment({
      serviceId: appointment.service_id,
      professionalId: appointment.professional_id,
      date: appointment.appointment_date,
      startTime: appointment.start_time,
      branchId: appointment.branch_id,
      notes: appointment.notes,
      clientId: appointment.client_id
    });
  },

  async updateAppointmentStatus(id: string, status: Appointment['status']): Promise<Appointment> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.from('appointments').update({ status }).eq('id', id).select().single();
    if (error) throw rpcError(error);
    safeNotifyAppointment({ appointmentId: id, event: 'status' });
    // Facturación automática: el servidor solo emite si el negocio la tiene activada
    if (status === 'attended') {
      apiFetch(`/api/sri/appointments/${id}/invoice`, { body: { auto: true } }).catch((e) =>
        console.warn('[SRI] Factura automática no emitida:', e.message)
      );
    }
    return normalizeAppointment(data);
  },

  /** Cancelación con la política de anticipación del negocio (clientes) o libre (personal). */
  /** El personal registra que el cliente pagó el saldo en el local. */
  async markBalancePaid(id: string, method: 'cash' | 'transfer' | 'card' = 'cash'): Promise<Appointment> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('mark_balance_paid', { p_appointment_id: id, p_method: method });
    if (error) throw rpcError(error);
    return normalizeAppointment(data);
  },

  async cancelAppointment(id: string, reason?: string): Promise<Appointment> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('cancel_appointment', { p_appointment_id: id, p_reason: reason || null });
    if (error) throw rpcError(error);
    safeNotifyAppointment({ appointmentId: id, event: 'status' });
    return normalizeAppointment(data);
  },

  // --- SUCURSALES ---
  async getBranches(businessId: string): Promise<Branch[]> {
    if (!supabase || !isValidUUID(businessId)) return [];
    const { data, error } = await supabase
      .from('branches')
      .select('*')
      .eq('business_id', businessId)
      .order('is_main', { ascending: false })
      .order('sort_order')
      .order('name');
    if (error) {
      console.error('Error al consultar sucursales:', error.message);
      return [];
    }
    return data || [];
  },

  async createBranch(branch: Partial<Branch> & { business_id: string; name: string; slug: string; address: string }): Promise<Branch> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      business_id: branch.business_id,
      name: branch.name,
      slug: branch.slug,
      address: branch.address,
      phone: branch.phone || null,
      whatsapp: branch.whatsapp || null,
      email: branch.email || null,
      google_maps_url: branch.google_maps_url || null,
      latitude: branch.latitude ?? null,
      longitude: branch.longitude ?? null,
      cover_url: branch.cover_url || null,
      is_active: branch.is_active !== false
    };
    if (branch.sri_estab) payload.sri_estab = branch.sri_estab;
    if (branch.sri_pto_emi) payload.sri_pto_emi = branch.sri_pto_emi;
    const { data, error } = await supabase.from('branches').insert(payload).select().single();
    if (error) throw rpcError(error);
    return data;
  },

  async updateBranch(id: string, branch: Partial<Branch>): Promise<Branch> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {};
    (['name', 'slug', 'address', 'phone', 'whatsapp', 'email', 'google_maps_url', 'latitude', 'longitude', 'cover_url', 'is_active',
      'sri_estab', 'sri_pto_emi', 'sri_next_secuencial', 'sort_order'] as (keyof Branch)[]).forEach((field) => {
      if (branch[field] !== undefined) payload[field] = branch[field] === '' ? null : branch[field];
    });
    const { data, error } = await supabase.from('branches').update(payload).eq('id', id).select().single();
    if (error) throw rpcError(error);
    return data;
  },

  async deleteBranch(id: string): Promise<void> {
    if (!supabase) return;
    const { error } = await supabase.from('branches').delete().eq('id', id);
    if (error) {
      if (/foreign key|violates/i.test(error.message)) {
        throw new Error('La sucursal tiene citas registradas. Desactívala en lugar de eliminarla.');
      }
      throw rpcError(error);
    }
  },

  async getBranchServices(branchIds: string[]): Promise<BranchService[]> {
    if (!supabase || branchIds.length === 0) return [];
    const { data, error } = await supabase.from('branch_services').select('*').in('branch_id', branchIds);
    if (error) {
      console.error('Error al consultar servicios por sucursal:', error.message);
      return [];
    }
    return (data || []).map((r: any) => ({ ...r, price_override: r.price_override === null ? null : Number(r.price_override) }));
  },

  async setBranchService(row: BranchService): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const price = row.price_override;
    const { error } = await supabase.from('branch_services').upsert({
      branch_id: row.branch_id,
      service_id: row.service_id,
      is_active: row.is_active,
      price_override: price === null || price === undefined || Number.isNaN(price) ? null : price
    });
    if (error) throw rpcError(error);
  },

  async getSchedules(professionalIds: string[]): Promise<ProfessionalSchedule[]> {
    if (!supabase || professionalIds.length === 0) return [];
    const { data, error } = await supabase
      .from('professional_schedules')
      .select('*')
      .in('professional_id', professionalIds)
      .order('weekday');
    if (error) {
      console.error('Error al consultar horarios:', error.message);
      return [];
    }
    return (data || []).map(normalizeSchedule);
  },

  /**
   * Reemplaza el horario de un profesional en las sucursales indicadas.
   * Un profesional solo puede atender en una sucursal por día.
   */
  async saveProfessionalSchedules(professionalId: string, branchIds: string[], rows: ProfessionalSchedule[]): Promise<void> {
    if (!supabase) throw new Error('Supabase no está configurado');
    if (branchIds.length) {
      const { error: delError } = await supabase
        .from('professional_schedules')
        .delete()
        .eq('professional_id', professionalId)
        .in('branch_id', branchIds);
      if (delError) throw rpcError(delError);
    }
    if (rows.length) {
      const { error } = await supabase.from('professional_schedules').insert(
        rows.map((r) => ({
          professional_id: professionalId,
          branch_id: r.branch_id,
          weekday: r.weekday,
          start_time: r.start_time,
          end_time: r.end_time,
          break_start: r.break_start || null,
          break_end: r.break_end || null
        }))
      );
      if (error) {
        if (/duplicate|unique/i.test(error.message)) {
          throw new Error('Un profesional solo puede atender en una sucursal por día. Revisa los días repetidos.');
        }
        throw rpcError(error);
      }
    }
  },

  async getBusinessLimits(businessId: string): Promise<PlanLimits | null> {
    if (!supabase || !isValidUUID(businessId)) return null;
    const { data, error } = await supabase.rpc('business_limits', { p_business_id: businessId });
    if (error) return null;
    return data as PlanLimits;
  },

  // --- PAGOS ---
  async businessAcceptsOnlinePayments(businessId: string): Promise<boolean> {
    if (!supabase || !isValidUUID(businessId)) return false;
    const { data, error } = await supabase.rpc('business_accepts_online_payments', { p_business_id: businessId });
    if (error) return false;
    return Boolean(data);
  },

  async getPayments(businessId: string): Promise<Payment[]> {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('payments')
      .select('*, appointment:appointments(appointment_date, start_time, client:profiles!appointments_client_id_fkey(full_name, email), service:services(name))')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      console.error('Error al consultar pagos:', error.message);
      return [];
    }
    return (data || []) as Payment[];
  },

  async getPaymentSettings(businessId: string): Promise<PaymentSettings> {
    const res = await apiFetch<{ settings: PaymentSettings }>(`/api/businesses/${businessId}/payment-settings`);
    return res.settings;
  },

  async savePaymentSettings(businessId: string, settings: Partial<PaymentSettings> & { token?: string; clear_token?: boolean }): Promise<PaymentSettings> {
    const res = await apiFetch<{ settings: PaymentSettings }>(`/api/businesses/${businessId}/payment-settings`, {
      method: 'PUT',
      body: settings
    });
    return res.settings;
  },

  /** Inicia el pago de una cita en estado awaiting_payment. Devuelve la URL a la que redirigir. */
  async preparePayment(appointmentId: string): Promise<{ redirectUrl: string; mode: string; payWithPayPhone?: string }> {
    return apiFetch('/api/payments/prepare', { body: { appointmentId } });
  },

  async confirmPayment(params: { id?: string | null; clientTransactionId: string; cancelled?: boolean; returnQuery?: string }): Promise<PaymentSummary> {
    const res = await apiFetch<{ payment: PaymentSummary }>('/api/payments/confirm', { body: params });
    return res.payment;
  },

  async getMockPayment(clientTransactionId: string): Promise<PaymentSummary> {
    const res = await apiFetch<{ payment: PaymentSummary }>(`/api/payments/mock/${encodeURIComponent(clientTransactionId)}`);
    return res.payment;
  },

  async completeMockPayment(clientTransactionId: string, approved: boolean): Promise<PaymentSummary> {
    const res = await apiFetch<{ payment: PaymentSummary }>('/api/payments/mock/complete', {
      body: { clientTransactionId, approved }
    });
    return res.payment;
  },

  // --- PLAN DE RESERVASEC (lo paga el negocio) ---
  async getSubscription(businessId: string): Promise<SubscriptionOverview> {
    return apiFetch<SubscriptionOverview>(`/api/subscriptions/${businessId}`);
  },

  async getPlatformBilling(): Promise<PlatformBillingOverview> {
    return apiFetch<PlatformBillingOverview>('/api/platform/plan-billing');
  },

  async savePlatformBilling(params: {
    enabled: boolean;
    environment: 'test' | 'live';
    store_id: string;
    token?: string;
    clear_token?: boolean;
  }): Promise<PlatformBillingSettings> {
    const res = await apiFetch<{ settings: PlatformBillingSettings }>('/api/platform/plan-billing', { method: 'PUT', body: params });
    return res.settings;
  },

  async startPlanCheckout(
    businessId: string,
    params: { plan: string; cycle: PlanBillingCycle; extra_professionals: number },
  ): Promise<{ redirectUrl: string; clientTransactionId: string; mode: string }> {
    return apiFetch(`/api/subscriptions/${businessId}/checkout`, { body: params });
  },

  async confirmPlanPayment(params: {
    id?: string | null;
    clientTransactionId: string;
    cancelled?: boolean;
    approved?: boolean;
    returnQuery?: string;
  }): Promise<SubscriptionPaymentSummary> {
    const res = await apiFetch<{ payment: SubscriptionPaymentSummary }>('/api/subscriptions/confirm', { body: params });
    return res.payment;
  },

  async refundPayment(paymentId: string): Promise<PaymentSummary> {
    const res = await apiFetch<{ payment: PaymentSummary }>(`/api/payments/${paymentId}/refund`, { body: {} });
    return res.payment;
  },

  // --- FACTURACIÓN ELECTRÓNICA SRI ---
  async getTaxSettings(businessId: string): Promise<TaxSettings> {
    const res = await apiFetch<{ settings: TaxSettings }>(`/api/sri/businesses/${businessId}/settings`);
    return res.settings;
  },

  async saveTaxSettings(
    businessId: string,
    settings: Partial<TaxSettings> & { certificate_base64?: string; certificate_password?: string }
  ): Promise<TaxSettings> {
    const res = await apiFetch<{ settings: TaxSettings }>(`/api/sri/businesses/${businessId}/settings`, {
      method: 'PUT',
      body: settings
    });
    return res.settings;
  },

  async getInvoices(businessId: string): Promise<ElectronicInvoice[]> {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('electronic_invoices')
      .select('id, business_id, appointment_id, ambiente, numero, secuencial, clave_acceso, fecha_emision, buyer_id_type, buyer_id, buyer_name, buyer_email, buyer_address, iva_rate, subtotal_iva, subtotal_0, iva, total, forma_pago, items, status, sri_messages, authorization_number, authorized_at, created_at')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) {
      console.error('Error al consultar facturas:', error.message);
      return [];
    }
    return (data || []) as ElectronicInvoice[];
  },

  async getInvoiceXml(invoiceId: string): Promise<{ xml: string; numero: string } | null> {
    if (!supabase) return null;
    const { data } = await supabase
      .from('electronic_invoices')
      .select('numero, xml_authorized, xml_signed')
      .eq('id', invoiceId)
      .maybeSingle();
    if (!data) return null;
    return { xml: data.xml_authorized || data.xml_signed || '', numero: data.numero };
  },

  /** Emite la factura electrónica de una cita (firma + envío al SRI). */
  async issueInvoice(appointmentId: string, buyer?: BuyerData | null, auto = false): Promise<InvoiceResult> {
    const res = await apiFetch<{ invoice: InvoiceResult }>(`/api/sri/appointments/${appointmentId}/invoice`, {
      body: { buyer: buyer || undefined, auto }
    });
    return res.invoice;
  },

  async refreshInvoice(invoiceId: string): Promise<InvoiceResult> {
    const res = await apiFetch<{ invoice: InvoiceResult }>(`/api/sri/invoices/${invoiceId}/refresh`, { body: {} });
    return res.invoice;
  },

  async syncDeclarations(businessId: string): Promise<TaxDeclaration[]> {
    const res = await apiFetch<{ declarations: TaxDeclaration[] }>(`/api/sri/businesses/${businessId}/declarations/sync`, { body: {} });
    return res.declarations;
  },

  async markDeclaration(id: string, declared: boolean, notes?: string): Promise<void> {
    if (!supabase) return;
    const { error } = await supabase
      .from('tax_declarations')
      .update({
        status: declared ? 'declared' : 'pending',
        declared_at: declared ? new Date().toISOString() : null,
        notes: notes ?? null
      })
      .eq('id', id);
    if (error) throw rpcError(error);
  },

  /** Datos de facturación del propio cliente (cédula/RUC, nombre, dirección). */
  async updateMyBillingData(userId: string, data: { tax_id_type: string | null; tax_id: string | null; billing_name: string | null; billing_address: string | null }): Promise<void> {
    if (!supabase) return;
    const { error } = await supabase.from('profiles').update(data).eq('id', userId);
    if (error) throw rpcError(error);
  },

  // --- CIERRES / FERIADOS ---
  async getClosures(businessId: string): Promise<BusinessClosure[]> {
    if (!supabase) return [];
    const { data, error } = await supabase
      .from('business_closures')
      .select('*')
      .eq('business_id', businessId)
      .gte('closure_date', new Date(Date.now() - 86400000).toISOString().slice(0, 10))
      .order('closure_date');
    if (error) {
      console.error('Error al consultar cierres:', error.message);
      return [];
    }
    return data || [];
  },

  async createClosure(closure: Omit<BusinessClosure, 'id' | 'created_at'>): Promise<BusinessClosure> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.from('business_closures').insert({
      business_id: closure.business_id,
      professional_id: closure.professional_id || null,
      branch_id: closure.branch_id || null,
      closure_date: closure.closure_date,
      reason: closure.reason || null
    }).select().single();
    if (error) throw rpcError(error);
    return data;
  },

  async deleteClosure(id: string): Promise<void> {
    if (!supabase) return;
    const { error } = await supabase.from('business_closures').delete().eq('id', id);
    if (error) throw rpcError(error);
  },

  // --- LEADS (landing para negocios) ---
  async submitLead(lead: Record<string, string>): Promise<void> {
    await apiFetch('/api/leads', { body: lead });
  },

  async getLeads(): Promise<Lead[]> {
    if (!supabase) return [];
    const { data, error } = await supabase.from('leads').select('*').order('created_at', { ascending: false }).limit(500);
    if (error) {
      console.error('Error al consultar leads:', error.message);
      return [];
    }
    return data || [];
  },

  async updateLeadStatus(id: string, status: Lead['status']): Promise<void> {
    if (!supabase) return;
    const { error } = await supabase.from('leads').update({ status }).eq('id', id);
    if (error) throw rpcError(error);
  },

  // --- STORAGE ---
  /** Sube una imagen/PDF al bucket "media" bajo business/<id>/ y devuelve la URL pública. */
  async uploadMedia(businessId: string, file: File): Promise<string> {
    if (!supabase || !isValidUUID(businessId)) throw new Error('Storage no disponible');
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '');
    const path = `business/${businessId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('media').upload(path, file, {
      cacheControl: '31536000',
      upsert: false,
      contentType: file.type || undefined
    });
    if (error) throw rpcError(error);
    return supabase.storage.from('media').getPublicUrl(path).data.publicUrl;
  },

  async deleteAppointment(id: string): Promise<void> {
    if (!supabase || !isValidUUID(id)) return;
    const { error } = await supabase.from('appointments').delete().eq('id', id);
    if (error) throw error;
  },

  // --- RESEÑAS ---
  async getReviews(businessId: string): Promise<Review[]> {
    if (!supabase || !isValidUUID(businessId)) return [];
    try {
      const { data, error } = await supabase.from('reviews').select('*').eq('business_id', businessId).order('created_at', { ascending: false });
      if (error) {
        console.error('Error al consultar reseñas en Supabase:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Excepción al consultar reseñas en Supabase:', err);
      return [];
    }
  },

  async createReview(review: Omit<Review, 'id' | 'created_at'>): Promise<Review> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      business_id: review.business_id,
      client_id: review.client_id,
      client_name: review.client_name,
      rating: review.rating,
      comment: review.comment,
      is_verified: review.is_verified !== false
    };
    const { data, error } = await supabase.from('reviews').insert(payload).select().single();
    if (error) throw error;
    return data;
  },

  // --- HISTORIAL CLÍNICO / FICHA DEL CLIENTE ---
  async getClientHistory(clientId: string, businessId?: string): Promise<ClientHistoryRecord[]> {
    if (!supabase || !isValidUUID(clientId)) return [];
    try {
      let query = supabase.from('client_histories').select('*').eq('client_id', clientId).order('consultation_date', { ascending: false });
      if (businessId && isValidUUID(businessId)) {
        query = query.eq('business_id', businessId);
      }
      const { data, error } = await query;
      if (error) {
        console.error('Error al consultar historial en Supabase:', error.message || error);
        return [];
      }
      return data || [];
    } catch (err) {
      console.error('Excepción al consultar historial en Supabase:', err);
      return [];
    }
  },

  async createClientHistory(record: Omit<ClientHistoryRecord, 'id' | 'created_at'>): Promise<ClientHistoryRecord> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {
      business_id: record.business_id,
      client_id: record.client_id,
      client_name: record.client_name,
      consultation_date: record.consultation_date,
      reason: record.reason,
      clinical_picture: record.clinical_picture,
      diagnosis: record.diagnosis,
      treatment: record.treatment,
      prescription: record.prescription,
      created_by_name: record.created_by_name
    };
    if (record.appointment_id && isValidUUID(record.appointment_id)) {
      payload.appointment_id = record.appointment_id;
    }
    const { data, error } = await supabase.from('client_histories').insert(payload).select().single();
    if (error) throw error;
    return data;
  },

  async updateClientHistory(id: string, record: Partial<ClientHistoryRecord>): Promise<ClientHistoryRecord> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const payload: any = {};
    if (record.reason !== undefined) payload.reason = record.reason;
    if (record.clinical_picture !== undefined) payload.clinical_picture = record.clinical_picture;
    if (record.diagnosis !== undefined) payload.diagnosis = record.diagnosis;
    if (record.treatment !== undefined) payload.treatment = record.treatment;
    if (record.prescription !== undefined) payload.prescription = record.prescription;
    if (record.consultation_date !== undefined) payload.consultation_date = record.consultation_date;

    const { data, error } = await supabase.from('client_histories').update(payload).eq('id', id).select().single();
    if (error) throw error;
    return data;
  },

  async deleteClientHistory(id: string): Promise<void> {
    if (!supabase || !isValidUUID(id)) return;
    const { error } = await supabase.from('client_histories').delete().eq('id', id);
    if (error) throw error;
  },

  // --- MÉTRICAS (calculadas en la base de datos) ---
  async getBusinessMetrics(businessId: string, from: string, to: string, filters: { professionalId?: string; serviceId?: string; branchId?: string } = {}): Promise<BusinessMetrics> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('business_metrics', {
      p_business_id: businessId,
      p_from: from,
      p_to: to,
      p_professional_id: filters.professionalId || null,
      p_service_id: filters.serviceId || null,
      p_branch_id: filters.branchId || null
    });
    if (error) throw rpcError(error);
    return data as BusinessMetrics;
  },

  async getPlatformMetrics(): Promise<PlatformMetrics> {
    if (!supabase) throw new Error('Supabase no está configurado');
    const { data, error } = await supabase.rpc('platform_metrics');
    if (error) throw rpcError(error);
    return data as PlatformMetrics;
  }
};
