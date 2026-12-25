// Definiciones de tipos para la plataforma de gestión de citas

export type UserRole = 'superadmin' | 'admin' | 'branch_admin' | 'professional' | 'client';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  business_id?: string; // Negocio principal (derivado de business_members)
  branch_id?: string | null; // Sucursal que administra (rol branch_admin)
  phone?: string;
  // Datos de facturación (SRI)
  tax_id_type?: '04' | '05' | '06' | '07' | null;
  tax_id?: string | null;
  billing_name?: string | null;
  billing_address?: string | null;
  created_at: string;
}

export type BusinessPlan = 'esencial' | 'profesional' | 'premium';
export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled';

export interface PlanLimits {
  branches: number | null;
  professionals: number | null;
  online_payments: boolean;
  invoices_per_month: number | null;
  extra_professionals?: number;
}

export interface Branch {
  id: string;
  business_id: string;
  name: string;
  slug: string;
  address: string;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  google_maps_url?: string | null;
  /** Coordenadas para el mapa público */
  latitude?: number | null;
  longitude?: number | null;
  cover_url?: string | null;
  timezone?: string;
  sri_estab: string;
  sri_pto_emi: string;
  sri_next_secuencial: number;
  is_main: boolean;
  is_active: boolean;
  sort_order?: number;
  created_at: string;
}

export interface BranchService {
  branch_id: string;
  service_id: string;
  is_active: boolean;
  price_override: number | null;
}

export interface ProfessionalSchedule {
  id?: string;
  professional_id: string;
  branch_id: string;
  weekday: number; // 1 = lunes … 7 = domingo
  start_time: string; // "HH:MM"
  end_time: string;
  break_start?: string | null;
  break_end?: string | null;
}

export interface Business {
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  logo_url: string;
  cover_url: string;
  phone: string;
  address: string;
  gallery_urls: string[];
  certificates: Certificate[];
  is_visible?: boolean; // Ocultar/mostrar al público
  google_maps_url?: string;
  email?: string | null;
  whatsapp?: string | null;
  plan?: BusinessPlan;
  status?: 'active' | 'suspended';
  subscription_status?: SubscriptionStatus;
  trial_ends_at?: string | null;
  current_period_end?: string | null;
  max_branches_override?: number | null;
  max_professionals_override?: number | null;
  extra_professionals?: number;
  timezone?: string;
  // Reglas de agenda
  slot_interval_minutes?: number | null;
  /** Minutos libres que el profesional necesita tras cada cita */
  buffer_minutes?: number;
  min_advance_minutes?: number;
  max_advance_days?: number;
  cancellation_hours?: number;
  auto_confirm?: boolean;
  created_at: string;
}

export interface BusinessMember {
  business_id: string;
  user_id: string;
  role: 'owner' | 'admin' | 'branch_admin' | 'professional';
  branch_id?: string | null;
  created_at: string;
  full_name?: string;
  email?: string;
}

export interface Certificate {
  title: string;
  institution: string;
  year: string;
  file_url?: string;
  file_name?: string;
}

export interface Category {
  id: string;
  name: string;
  description?: string;
  created_at: string;
}

export type PaymentMode = 'none' | 'deposit' | 'full';

export interface Service {
  id: string;
  business_id: string;
  category_id?: string;
  name: string;
  description: string;
  duration_minutes: number;
  price: number;
  image_url?: string;
  image_urls?: string[];
  payment_mode?: PaymentMode;
  deposit_percent?: number;
  /** false = archivado: conserva su historial pero no se puede reservar */
  is_active?: boolean;
  created_at: string;
}

export interface Professional {
  id: string;
  business_id: string;
  name: string;
  email?: string;
  specialty: string;
  avatar_url: string;
  work_start_time: string; // "HH:MM"
  work_end_time: string;   // "HH:MM"
  work_days: number[];     // 1 = Lunes ... 7 = Domingo
  break_start?: string | null;
  break_end?: string | null;
  is_active?: boolean;
  service_ids?: string[];
  user_id?: string;
  created_at: string;
}

export type AppointmentStatus =
  | 'pending'
  | 'awaiting_payment'
  | 'reserved'
  | 'attended'
  | 'cancelled'
  | 'no_show'
  | 'expired'
  // Estados heredados (se normalizan en la base de datos)
  | 'confirmed'
  | 'completed';

export type BalancePaymentMethod = 'cash' | 'transfer' | 'card' | 'online';

export type AppointmentPaymentStatus = 'not_required' | 'pending' | 'deposit_paid' | 'paid' | 'refunded' | 'failed';

export interface Appointment {
  id: string;
  business_id: string;
  branch_id: string;
  client_id: string;
  service_id: string;
  professional_id: string;
  appointment_date: string; // "YYYY-MM-DD"
  start_time: string;       // "HH:MM"
  end_time: string;         // "HH:MM"
  status: AppointmentStatus;
  notes?: string;
  price_at_booking?: number;
  amount_due?: number;
  /** Reserva manual de una persona sin cuenta */
  is_walk_in?: boolean;
  /** IVA (%) que se suma al precio al cobrar; 0 si el precio ya lo incluye */
  tax_rate_added?: number;
  /** Total cobrado (abonos en línea + saldo). */
  amount_paid?: number;
  balance_paid_at?: string | null;
  balance_payment_method?: BalancePaymentMethod | null;
  payment_status?: AppointmentPaymentStatus;
  payment_expires_at?: string | null;
  source?: 'online' | 'manual';
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  created_at: string;
  // Campos cruzados (opcionales para el frontend)
  client_name?: string;
  client_email?: string;
  client_phone?: string;
  client_billing?: {
    tax_id_type?: SriIdType | null;
    tax_id?: string | null;
    billing_name?: string | null;
    billing_address?: string | null;
  };
  service_name?: string;
  professional_name?: string;
  business_name?: string;
  branch_name?: string;
}

export interface Review {
  id: string;
  business_id: string;
  client_id: string;
  client_name: string;
  rating: number;
  comment: string;
  is_verified: boolean;
  created_at: string;
}

export interface ClientHistoryRecord {
  id: string;
  business_id: string;
  client_id: string;
  client_name: string;
  appointment_id?: string;
  consultation_date: string;
  reason: string;
  clinical_picture: string;
  diagnosis: string;
  treatment: string;
  prescription: string;
  created_at: string;
  created_by_name: string;
}

export interface BusinessClosure {
  id: string;
  business_id: string;
  professional_id?: string | null;
  branch_id?: string | null;
  closure_date: string;
  reason?: string | null;
  created_at: string;
}

// ------------------------------------------------------------------
// Pagos
// ------------------------------------------------------------------
export type PaymentEnvironment = 'mock' | 'test' | 'live';

export interface PaymentSettings {
  enabled: boolean;
  environment: PaymentEnvironment;
  store_id: string;
  has_token: boolean;
  tax_rate: number;
  prices_include_tax: boolean;
  payment_window_minutes: number;
  mock_allowed: boolean;
  encryption_configured: boolean;
  response_url: string;
}

export interface Payment {
  id: string;
  business_id: string;
  appointment_id?: string | null;
  client_id?: string | null;
  environment: PaymentEnvironment;
  kind: 'deposit' | 'full' | 'balance';
  client_transaction_id: string;
  provider_transaction_id?: number | null;
  amount_cents: number;
  tax_cents: number;
  status: 'created' | 'approved' | 'canceled' | 'failed' | 'refunded';
  authorization_code?: string | null;
  card_brand?: string | null;
  last_digits?: string | null;
  notes?: string | null;
  approved_at?: string | null;
  refunded_at?: string | null;
  created_at: string;
  appointment?: {
    appointment_date: string;
    start_time: string;
    client?: { full_name: string; email: string } | null;
    service?: { name: string } | null;
  } | null;
}

export interface PaymentSummary {
  status: Payment['status'];
  amount: number;
  kind: 'deposit' | 'full' | 'balance';
  environment: PaymentEnvironment;
  authorization_code?: string | null;
  card_brand?: string | null;
  last_digits?: string | null;
  notes?: string | null;
  appointment?: {
    id: string;
    appointment_date: string;
    start_time: string;
    status: AppointmentStatus;
    payment_status: AppointmentPaymentStatus;
    amount_due: number;
    price_at_booking: number;
    service?: { name: string } | null;
    business?: { name: string; slug: string } | null;
  } | null;
}

// ------------------------------------------------------------------
// Métricas
// ------------------------------------------------------------------
export interface MetricsKpis {
  total: number;
  attended: number;
  cancelled: number;
  no_show: number;
  upcoming?: number;
  online?: number;
  revenue_attended: number;
  revenue_projected?: number;
  revenue_collected: number;
  unique_clients: number;
  new_clients?: number;
  booked_minutes?: number;
  capacity_minutes?: number;
}

export interface BusinessMetrics {
  range: { from: string; to: string; previous_from: string; previous_to: string };
  current: MetricsKpis;
  previous: MetricsKpis;
  rating: { average: number | null; count: number };
  daily: { date: string; appointments: number; attended: number; cancelled: number; revenue: number }[];
  by_branch?: { id: string; name: string; count: number; attended: number; revenue: number }[];
  by_service: { id: string; name: string; count: number; attended: number; revenue: number }[];
  by_professional: { id: string; name: string; count: number; attended: number; no_show: number; revenue: number; booked_minutes: number }[];
  by_status: { status: AppointmentStatus; count: number }[];
  by_hour: { hour: number; count: number }[];
  by_weekday: { weekday: number; count: number }[];
}

export interface PlatformMetrics {
  businesses: number;
  active_businesses: number;
  users: number;
  clients: number;
  appointments: number;
  attended: number;
  revenue_attended: number;
  revenue_collected: number;
  plans: Record<string, number>;
  monthly: { month: string; appointments: number; new_businesses: number; new_users: number; revenue: number }[];
  top_businesses: { id: string; name: string; slug: string; plan: string; appointments: number; revenue: number }[];
}

// ------------------------------------------------------------------
// Facturación electrónica SRI
// ------------------------------------------------------------------
export type SriIdType = '04' | '05' | '06' | '07';
export type TaxRegimen = 'general' | 'rimpe_emprendedor' | 'rimpe_negocio_popular';

export interface TaxSettings {
  enabled: boolean;
  ruc: string;
  razon_social: string;
  nombre_comercial: string;
  dir_matriz: string;
  dir_establecimiento: string;
  estab: string;
  pto_emi: string;
  next_secuencial: number;
  ambiente: '1' | '2';
  regimen: TaxRegimen;
  obligado_contabilidad: boolean;
  contribuyente_especial: string;
  agente_retencion: string;
  iva_rate: number;
  prices_include_tax: boolean;
  auto_invoice: boolean;
  reminder_days: number;
  has_certificate: boolean;
  cert_subject: string | null;
  cert_valid_to: string | null;
  declaration_frequency: 'mensual' | 'semestral' | 'ninguna';
  encryption_configured: boolean;
}

export interface ElectronicInvoice {
  id: string;
  business_id: string;
  appointment_id?: string | null;
  ambiente: '1' | '2';
  numero: string;
  secuencial: number;
  clave_acceso: string;
  fecha_emision: string;
  buyer_id_type: SriIdType;
  buyer_id: string;
  buyer_name: string;
  buyer_email?: string | null;
  buyer_address?: string | null;
  iva_rate: number;
  subtotal_iva: number;
  subtotal_0: number;
  iva: number;
  total: number;
  forma_pago: string;
  items: { codigo: string; descripcion: string; cantidad: number; precioUnitario: number; subtotal: number; iva: number }[];
  status: 'pending' | 'signed' | 'received' | 'authorized' | 'rejected' | 'error';
  sri_messages?: { identificador?: string; mensaje?: string; informacionAdicional?: string; tipo?: string }[] | null;
  authorization_number?: string | null;
  authorized_at?: string | null;
  xml_signed?: string | null;
  xml_authorized?: string | null;
  created_at: string;
}

export interface InvoiceResult {
  id?: string;
  numero?: string;
  status?: ElectronicInvoice['status'];
  total?: number;
  message?: string;
  skipped?: boolean;
  reason?: string;
}

export interface BuyerData {
  id_type: SriIdType;
  id: string;
  name: string;
  email?: string;
  address?: string;
}

export interface TaxDeclaration {
  id: string;
  business_id: string;
  form: string;
  period_key: string;
  period_from: string;
  period_to: string;
  due_date: string;
  status: 'pending' | 'declared';
  declared_at?: string | null;
  notes?: string | null;
  summary?: {
    label?: string;
    invoices: number;
    subtotal_iva: number;
    subtotal_0: number;
    iva: number;
    total: number;
    not_authorized: number;
    attended_without_invoice: number;
    attended_without_invoice_amount: number;
    casilleros?: { casillero: string; descripcion: string; valor: number }[];
  } | null;
}

export interface Lead {
  id: string;
  business_name: string;
  contact_name: string;
  email: string;
  phone?: string | null;
  city?: string | null;
  category?: string | null;
  message?: string | null;
  status: 'new' | 'contacted' | 'won' | 'lost';
  created_at: string;
}

/** @deprecated Reemplazado por BusinessMetrics (calculado en la base de datos). */
export interface BusinessAnalytics {
  totalAppointments: number;
  completedAppointments: number;
  cancelledAppointments: number;
  totalRevenue: number;
  averageRating: number;
  popularServices: { serviceName: string; count: number; revenue: number }[];
  professionalLoad: { professionalName: string; count: number }[];
  appointmentsByStatus: { status: string; count: number }[];
}

// ------------------------------------------------------------------
// Pago del plan de ReservasEC (lo paga el negocio)
// ------------------------------------------------------------------
export type PlanBillingCycle = 'monthly' | 'annual';

export interface SubscriptionPaymentSummary {
  id: string;
  status: 'pending' | 'approved' | 'canceled' | 'failed';
  plan: 'esencial' | 'profesional' | 'premium';
  plan_name: string;
  cycle: PlanBillingCycle;
  extra_professionals: number;
  environment: 'mock' | 'test' | 'live';
  amount: number;
  tax: number;
  authorization_code?: string | null;
  card_brand?: string | null;
  last_digits?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  created_at: string;
}

export interface SubscriptionOverview {
  business: Pick<Business, 'id' | 'name' | 'plan' | 'subscription_status' | 'trial_ends_at' | 'current_period_end' | 'extra_professionals'>;
  usage: { branches: number; professionals: number };
  payments: SubscriptionPaymentSummary[];
  tax_rate: number;
  /** Cómo se cobra: null = pago en línea no disponible todavía. */
  mode: 'mock' | 'test' | 'live' | null;
}

/** Credenciales PayPhone de ReservasEC para cobrar los planes (vista del superadministrador). */
export interface PlatformBillingSettings {
  enabled: boolean;
  environment: 'test' | 'live';
  store_id: string;
  has_token: boolean;
  /** De dónde salen las credenciales: guardadas en la plataforma, variables de entorno o ninguna. */
  source: 'platform' | 'env' | null;
  encryption_configured: boolean;
  mock_allowed: boolean;
  mode: 'mock' | 'test' | 'live' | null;
  tax_rate: number;
  response_url: string;
  domain: string;
  updated_at: string | null;
}

export interface PlatformBillingOverview {
  settings: PlatformBillingSettings;
  payments: (SubscriptionPaymentSummary & { business_name: string })[];
}
