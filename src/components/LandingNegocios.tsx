import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight, BarChart3, BellRing, CalendarCheck, CalendarClock, Check, ChevronDown, CreditCard, Globe2,
  Loader2, MessageCircle, ShieldCheck, Sparkles, Users, X, ClipboardList, Building2, Receipt,
} from 'lucide-react';
import { db } from '../lib/db';
import { slugify } from '../lib/format';
import { Category, Profile } from '../types';
import { ENTERPRISE_NOTE, FAQS, INDUSTRIES, PLANS, TRIAL_DAYS, WHATSAPP_SALES } from '../content/landing';

interface LandingNegociosProps {
  currentUser: Profile | null;
  onRequireAuth: (mode: 'login' | 'signup') => void;
  onGoToCatalog: () => void;
  onGoToAdmin: () => void;
  onBusinessCreated: () => Promise<void>;
}

// ---------------------------------------------------------------------------
// Contenido editable de la landing (planes, contacto)
// ---------------------------------------------------------------------------
const FEATURES = [
  { icon: Globe2, title: 'Tu página de reservas', text: 'Un enlace propio con tus servicios, fotos, ubicación y reseñas verificadas, y una página para cada sucursal.' },
  { icon: CalendarClock, title: 'Agenda sin choques', text: 'La disponibilidad se calcula sola con horarios, descansos y feriados. Ni siquiera entre sucursales se cruzan los turnos.' },
  { icon: CreditCard, title: 'Cobros con PayPhone', text: 'Pide un abono o el pago total al reservar. Tarjeta o app PayPhone, con el dinero directo a tu cuenta.' },
  { icon: Receipt, title: 'Facturación SRI', text: 'Factura electrónica de cada cita enviada al SRI y tu declaración de IVA lista para presentar.' },
  { icon: Building2, title: 'Varias sucursales', text: 'Cada sucursal con su dirección, servicios, precios, horarios y numeración de facturas propia.' },
  { icon: BarChart3, title: 'Métricas que sirven', text: 'Ingresos, ocupación, inasistencias y horas pico, por profesional y comparando tus sucursales.' },
  { icon: Users, title: 'Tu equipo, ordenado', text: 'Profesionales con horarios en una o varias sucursales, administradores por sucursal y avisos automáticos por correo.' },
  { icon: ClipboardList, title: 'Fichas de clientes', text: 'Historial de cada atención con notas y tratamientos, exportable en PDF.' },
];

const fadeUp = {
  initial: { opacity: 0, y: 24 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-60px' },
  transition: { duration: 0.5 },
};

const inputClass =
  'w-full text-sm bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-xl px-3.5 py-3 focus:ring-2 focus:ring-[#c5a059] focus:border-transparent focus:outline-none placeholder-[#e2e8f0]/55';

// ---------------------------------------------------------------------------
// Vista previa del producto (maqueta HTML, sin imágenes externas)
// ---------------------------------------------------------------------------
function ProductPreview() {
  const slots = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30'];
  return (
    <div className="relative sm:pb-16 sm:pl-6 lg:pl-0" aria-hidden>
      <div className="absolute -inset-6 bg-[#c5a059]/10 blur-3xl rounded-full" />
      <div className="relative bg-[#1c2128] border border-[#2d333b] rounded-2xl shadow-2xl p-5 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#c5a059] text-[#0f1115] flex items-center justify-center font-display font-bold italic">B</div>
          <div>
            <p className="text-sm font-bold text-[#e2e8f0]">Barbería Central</p>
            <p className="text-micro text-[#e2e8f0]/70">Corte + barba · 45 min · $15,00</p>
          </div>
          <span className="ml-auto text-micro font-bold text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-full">Abierto</span>
        </div>
        <div>
          <p className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70 mb-2">Jueves 14 · horarios disponibles</p>
          <div className="grid grid-cols-3 gap-2">
            {slots.map((s, i) => (
              <span
                key={s}
                className={`text-center font-mono text-xs py-2 rounded-lg border ${
                  i === 2 ? 'bg-[#c5a059] text-[#0f1115] border-[#c5a059] font-bold' : i === 4 ? 'border-[#2d333b] text-[#e2e8f0]/70 line-through' : 'border-[#2d333b] text-[#e2e8f0]/80'
                }`}
              >
                {s}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between bg-[#0f1115] border border-[#2d333b] rounded-xl p-3">
          <div>
            <p className="text-micro text-[#e2e8f0]/70">Abono para confirmar</p>
            <p className="font-mono font-bold text-[#c5a059]">$5.00</p>
          </div>
          <span className="flex items-center gap-1.5 text-xs font-bold bg-[#ff6b00] text-[#0f1115] px-3 py-2 rounded-lg">
            <CreditCard className="w-3.5 h-3.5" /> Pagar con PayPhone
          </span>
        </div>
      </div>

      <div className="hidden sm:block absolute bottom-0 left-0 lg:-left-8 w-52 bg-[#1c2128] border border-[#2d333b] rounded-2xl shadow-2xl p-4">
        <p className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Ingresos del mes</p>
        <p className="font-mono font-bold text-lg text-[#e2e8f0] mt-1 whitespace-nowrap">$2.480,00</p>
        <div className="flex items-end gap-1 h-10 mt-2">
          {[30, 45, 38, 60, 52, 75, 68].map((h, i) => (
            <span key={i} className="flex-1 rounded-t bg-[#c5a059]" style={{ height: `${h}%`, opacity: 0.5 + i * 0.07 }} />
          ))}
        </div>
      </div>

      <div className="hidden sm:flex absolute -top-5 right-2 lg:-right-6 items-center gap-2 bg-[#1c2128] border border-[#2d333b] rounded-xl shadow-xl px-3 py-2">
        <CalendarCheck className="w-4 h-4 text-emerald-400" />
        <span className="text-micro font-semibold text-[#e2e8f0]">Nueva reserva · 10:00</span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal de autoregistro del negocio
// ---------------------------------------------------------------------------
function OnboardingModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => Promise<void> }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [form, setForm] = useState({ name: '', slug: '', category: '', phone: '', address: '', description: '' });
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    db.getCategories().then(setCategories);
  }, []);

  const slug = slugTouched ? form.slug : slugify(form.name);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      setError(null);
      await db.createMyBusiness({ ...form, slug });
      await onCreated();
    } catch (err: any) {
      setError(err.message || 'No se pudo crear el negocio');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="onboarding-title">
      <motion.form
        onSubmit={submit}
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-[#16191f] border border-[#2d333b] rounded-2xl shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-6 space-y-4"
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 id="onboarding-title" className="font-display italic font-bold text-xl text-[#c5a059]">Crea tu negocio</h2>
            <p className="text-xs text-[#e2e8f0]/70 mt-1">En el siguiente paso agregas servicios, profesionales y fotos.</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-[#e2e8f0]/70 hover:text-[#e2e8f0]" aria-label="Cerrar">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          <label className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Nombre del negocio</label>
          <input aria-label="Nombre del negocio" required minLength={2} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} placeholder="Ej. Barbería Central" />
        </div>
        <div className="space-y-1.5">
          <label className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Tu enlace de reservas</label>
          <div className="flex items-center bg-[#0f1115] border border-[#2d333b] rounded-xl focus-within:ring-2 focus-within:ring-[#c5a059]">
            <span className="pl-3.5 text-sm text-[#e2e8f0]/70 shrink-0">{window.location.host}/</span>
            <input
              required
              value={slug}
              onChange={(e) => { setSlugTouched(true); setForm({ ...form, slug: slugify(e.target.value) }); }}
              className="flex-1 min-w-0 bg-transparent text-sm text-[#e2e8f0] py-3 pr-3.5 focus:outline-none"
              placeholder="barberia-central"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Categoría</label>
            <select aria-label="Categoría" required value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputClass}>
              <option value="">Selecciona…</option>
              {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              <option value="Otro">Otro</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Teléfono / WhatsApp</label>
            <input aria-label="Teléfono / WhatsApp" required minLength={7} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} placeholder="09 9999 9999" inputMode="tel" />
          </div>
        </div>
        <div className="space-y-1.5">
          <label className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Dirección del local</label>
          <input aria-label="Dirección del local" required minLength={5} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputClass} placeholder="Av. Amazonas N24-12, Quito" />
        </div>
        <div className="space-y-1.5">
          <label className="text-micro font-bold uppercase tracking-wider text-[#e2e8f0]/70">Descripción corta (opcional)</label>
          <textarea aria-label="Descripción corta (opcional)" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputClass} placeholder="¿Qué hace especial a tu negocio?" />
        </div>

        {error && <p className="text-xs text-red-300 bg-red-950/30 border border-red-900/50 rounded-lg p-2.5" role="alert">{error}</p>}

        <button type="submit" disabled={saving} className="w-full bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-sm py-3.5 rounded-xl flex items-center justify-center gap-2">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {saving ? 'Creando tu negocio…' : 'Crear negocio y configurar'}
        </button>
        <p className="text-micro text-center text-[#e2e8f0]/70">Tu negocio aparecerá en el catálogo cuando lo actives desde tu panel.</p>
      </motion.form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Formulario de contacto (leads)
// ---------------------------------------------------------------------------
function LeadForm() {
  const [form, setForm] = useState({ business_name: '', contact_name: '', email: '', phone: '', city: '', category: '', message: '', website: '' });
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState('');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setStatus('sending');
      await db.submitLead(form);
      setStatus('sent');
    } catch (err: any) {
      setError(err.message || 'No se pudo enviar');
      setStatus('error');
    }
  };

  if (status === 'sent') {
    return (
      <div className="text-center py-10 space-y-3">
        <div className="w-14 h-14 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 flex items-center justify-center mx-auto">
          <Check className="w-7 h-7" />
        </div>
        <h3 className="font-display italic font-bold text-xl text-[#c5a059]">¡Gracias! Te contactaremos pronto</h3>
        <p className="text-sm text-[#e2e8f0]/70">Un asesor te escribirá para ayudarte a configurar tu negocio.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3" id="lead-form">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <input required minLength={2} placeholder="Nombre del negocio" value={form.business_name} onChange={(e) => setForm({ ...form, business_name: e.target.value })} className={inputClass} aria-label="Nombre del negocio" />
        <input required minLength={2} placeholder="Tu nombre" value={form.contact_name} onChange={(e) => setForm({ ...form, contact_name: e.target.value })} className={inputClass} aria-label="Tu nombre" />
        <input required type="email" placeholder="Correo electrónico" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} aria-label="Correo" />
        <input placeholder="WhatsApp" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} inputMode="tel" aria-label="WhatsApp" />
        <input placeholder="Ciudad" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className={inputClass} aria-label="Ciudad" />
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={inputClass} aria-label="Tipo de negocio">
          <option value="">Tipo de negocio</option>
          {INDUSTRIES.map((i) => <option key={i} value={i}>{i}</option>)}
          <option value="Otro">Otro</option>
        </select>
      </div>
      <textarea rows={3} placeholder="¿Cuántos profesionales tienes? ¿Qué te gustaría mejorar?" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} className={inputClass} aria-label="Mensaje" />
      {/* Honeypot anti-spam: invisible para personas */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} className="hidden" aria-hidden />
      {status === 'error' && <p className="text-xs text-red-300" role="alert">{error}</p>}
      <button type="submit" disabled={status === 'sending'} className="w-full bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-sm py-3.5 rounded-xl flex items-center justify-center gap-2">
        {status === 'sending' ? <Loader2 className="w-4 h-4 animate-spin" /> : <MessageCircle className="w-4 h-4" />}
        Quiero una demostración
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Landing
// ---------------------------------------------------------------------------
export default function LandingNegocios({ currentUser, onRequireAuth, onGoToCatalog, onGoToAdmin, onBusinessCreated }: LandingNegociosProps) {
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [pendingOnboarding, setPendingOnboarding] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const hasBusiness = Boolean(currentUser && (currentUser.role === 'admin' || currentUser.role === 'superadmin') && currentUser.business_id);

  // Si el usuario se registra/inicia sesión desde la landing, continuar con el alta del negocio
  useEffect(() => {
    if (pendingOnboarding && currentUser) {
      setPendingOnboarding(false);
      setShowOnboarding(true);
    }
  }, [currentUser, pendingOnboarding]);

  const startOnboarding = () => {
    if (hasBusiness) {
      onGoToAdmin();
      return;
    }
    if (!currentUser) {
      setPendingOnboarding(true);
      onRequireAuth('signup');
      return;
    }
    setShowOnboarding(true);
  };

  const scrollToContact = () => document.getElementById('contacto')?.scrollIntoView({ behavior: 'smooth' });

  const primaryCta = useMemo(() => (hasBusiness ? 'Ir a mi panel' : `Probar ${TRIAL_DAYS} días gratis`), [hasBusiness]);

  return (
    <div className="text-[#e2e8f0] bg-[#0f1115] overflow-x-hidden" id="landing-negocios">
      {/* HERO */}
      <section className="relative">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[900px] h-[500px] bg-[#c5a059]/10 blur-[120px] rounded-full" />
        </div>
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 pb-24 lg:pt-24 lg:pb-32 grid lg:grid-cols-2 gap-14 items-center">
          <motion.div {...fadeUp} className="space-y-6">
            <h1 className="font-display font-bold text-4xl sm:text-5xl lg:text-6xl leading-[1.05] tracking-tight">
              Tu agenda llena, <span className="italic text-[#c5a059]">sin perseguir clientes</span> por WhatsApp.
            </h1>
            <p className="text-base sm:text-lg text-[#e2e8f0]/70 max-w-xl leading-relaxed">
              Tus clientes reservan solos las 24 horas, pagan el abono con PayPhone y tú ves en tiempo real cuánto gana cada sucursal.
              Facturas al SRI sin esfuerzo, menos inasistencias y cero choques de horario.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                onClick={startOnboarding}
                className="inline-flex items-center justify-center gap-2 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-sm px-6 py-4 rounded-xl shadow-lg shadow-[#c5a059]/20 transition-all hover:-translate-y-0.5"
                id="landing-primary-cta"
              >
                {primaryCta} <ArrowRight className="w-4 h-4" />
              </button>
              <button
                onClick={scrollToContact}
                className="inline-flex items-center justify-center gap-2 border border-[#2d333b] hover:border-[#c5a059]/50 text-[#e2e8f0] font-bold text-sm px-6 py-4 rounded-xl transition-all"
              >
                Agendar una demo
              </button>
            </div>
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#e2e8f0]/70">
              {[`${TRIAL_DAYS} días gratis, sin tarjeta`, 'Listo en minutos', 'Soporte por WhatsApp'].map((t) => (
                <li key={t} className="flex items-center gap-1.5"><Check className="w-3.5 h-3.5 text-[#c5a059]" />{t}</li>
              ))}
            </ul>
          </motion.div>
          <motion.div {...fadeUp} transition={{ duration: 0.6, delay: 0.1 }} className="lg:pl-10">
            <ProductPreview />
          </motion.div>
        </div>
      </section>

      {/* INDUSTRIAS */}
      <section className="border-y border-[#2d333b] bg-[#13161c]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-wrap justify-center gap-2">
          {INDUSTRIES.map((i) => (
            <span key={i} className="text-xs font-semibold text-[#e2e8f0]/70 border border-[#2d333b] rounded-full px-3 py-1.5">{i}</span>
          ))}
        </div>
      </section>

      {/* PROBLEMA → SOLUCIÓN */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28">
        <motion.div {...fadeUp} className="max-w-2xl">
          <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-tight">¿Te suena familiar?</h2>
          <p className="text-[#e2e8f0]/70 mt-3">Los problemas de siempre de un negocio con citas, resueltos de raíz.</p>
        </motion.div>
        <div className="grid md:grid-cols-3 gap-5 mt-12">
          {[
            { pain: 'Clientes que reservan y no llegan', fix: 'Pide un abono con PayPhone al reservar. Quien paga, llega; y si no, el abono cubre el tiempo perdido.', icon: CreditCard },
            { pain: 'Horas respondiendo mensajes', fix: 'Comparte tu enlace: el cliente ve los horarios libres y reserva solo, de día o de noche.', icon: MessageCircle },
            { pain: 'No sabes cuánto ganas', fix: 'Tu panel muestra ingresos, ocupación, horas pico y qué profesional rinde más, sin hojas de cálculo.', icon: BarChart3 },
          ].map(({ pain, fix, icon: Icon }) => (
            <motion.div key={pain} {...fadeUp} className="bg-[#1c2128] border border-[#2d333b] rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-sm text-red-300/90">
                <X className="w-4 h-4 shrink-0" /> <span className="line-through decoration-red-400/40">{pain}</span>
              </div>
              <div className="w-11 h-11 rounded-xl bg-[#c5a059]/10 border border-[#c5a059]/30 flex items-center justify-center">
                <Icon className="w-5 h-5 text-[#c5a059]" />
              </div>
              <p className="text-sm text-[#e2e8f0]/80 leading-relaxed">{fix}</p>
            </motion.div>
          ))}
        </div>
      </section>

      {/* FUNCIONALIDADES */}
      <section className="bg-[#13161c] border-y border-[#2d333b]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28">
          <motion.div {...fadeUp} className="text-center max-w-2xl mx-auto">
            <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-tight">Todo lo que tu negocio necesita, en un solo lugar</h2>
            <p className="text-[#e2e8f0]/70 mt-3">Sin instalar nada. Funciona en computadora, tablet y celular, para un local o para toda tu cadena.</p>
          </motion.div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-14">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <motion.div key={title} {...fadeUp} className="bg-[#1c2128] border border-[#2d333b] rounded-2xl p-5 hover:border-[#c5a059]/40 transition-colors">
                <Icon className="w-6 h-6 text-[#c5a059]" />
                <h3 className="font-bold text-sm mt-4">{title}</h3>
                <p className="text-xs text-[#e2e8f0]/70 mt-2 leading-relaxed">{text}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* PAYPHONE */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 grid lg:grid-cols-2 gap-14 items-center">
        <motion.div {...fadeUp} className="space-y-5">
          <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-tight">Cobra al reservar y olvídate de las inasistencias</h2>
          <p className="text-[#e2e8f0]/70 leading-relaxed">
            Tú decides por servicio: pago en el local, un abono (por ejemplo 30 %) o el pago total. El cliente paga con tarjeta o con la app
            PayPhone y la cita se confirma al instante.
          </p>
          <ul className="space-y-3">
            {[
              'El dinero va directo a tu cuenta de PayPhone Business',
              'El horario se aparta mientras el cliente paga y se libera si no completa el pago',
              'Política clara: reembolso solo si el cliente cancela dentro de las 24 h siguientes a su pago',
              'Reembolsos desde tu panel con un clic',
              'Tus credenciales se guardan cifradas y nunca se exponen',
            ].map((t) => (
              <li key={t} className="flex items-start gap-2.5 text-sm text-[#e2e8f0]/80">
                <ShieldCheck className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" /> {t}
              </li>
            ))}
          </ul>
        </motion.div>
        <motion.ol {...fadeUp} className="relative space-y-4">
          {[
            { step: '1', title: 'El cliente elige su horario', text: 'Ve solo los turnos realmente libres.' },
            { step: '2', title: 'Paga el abono con PayPhone', text: 'Tarjeta de crédito, débito o app PayPhone.' },
            { step: '3', title: 'La cita queda confirmada', text: 'Ambos reciben la confirmación por correo.' },
          ].map(({ step, title, text }) => (
            <li key={step} className="flex gap-4 bg-[#1c2128] border border-[#2d333b] rounded-2xl p-5">
              <span className="w-9 h-9 shrink-0 rounded-full bg-[#c5a059] text-[#0f1115] font-bold flex items-center justify-center">{step}</span>
              <div>
                <h3 className="font-bold text-sm">{title}</h3>
                <p className="text-xs text-[#e2e8f0]/70 mt-1">{text}</p>
              </div>
            </li>
          ))}
        </motion.ol>
      </section>

      {/* CÓMO EMPEZAR */}
      <section className="bg-[#13161c] border-y border-[#2d333b]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-20 text-center">
          <motion.h2 {...fadeUp} className="font-display font-bold text-3xl sm:text-4xl tracking-tight">Empieza hoy en 3 pasos</motion.h2>
          <div className="grid md:grid-cols-3 gap-6 mt-12 text-left">
            {[
              { n: '01', t: 'Crea tu negocio', d: 'Nombre, dirección y tu enlace de reservas. Si tienes más locales, agrega tus sucursales.' },
              { n: '02', t: 'Agrega servicios y equipo', d: 'Precios, duración y el horario de cada profesional en cada sucursal.' },
              { n: '03', t: 'Comparte tu enlace', d: 'En Instagram, WhatsApp o Google Maps y empieza a recibir reservas.' },
            ].map(({ n, t, d }) => (
              <motion.div key={n} {...fadeUp} className="space-y-2">
                <span className="font-mono text-3xl font-bold text-[#c5a059]/40">{n}</span>
                <h3 className="font-bold">{t}</h3>
                <p className="text-sm text-[#e2e8f0]/70">{d}</p>
              </motion.div>
            ))}
          </div>
          <button onClick={startOnboarding} className="mt-12 inline-flex items-center gap-2 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-sm px-6 py-4 rounded-xl">
            {primaryCta} <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* PLANES */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28" id="planes">
        <motion.div {...fadeUp} className="text-center max-w-2xl mx-auto">
          <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-tight">Planes simples, sin letra pequeña</h2>
          <p className="text-[#e2e8f0]/70 mt-3">{TRIAL_DAYS} días de prueba con todo el plan Profesional, sin tarjeta. Precios en USD + IVA.</p>
        </motion.div>
        <div className="grid md:grid-cols-3 gap-5 mt-14 items-stretch">
          {PLANS.map((plan) => (
            <motion.div
              key={plan.id}
              {...fadeUp}
              className={`relative rounded-2xl p-6 flex flex-col border ${
                plan.highlight ? 'bg-[#1c2128] border-[#c5a059] shadow-2xl shadow-[#c5a059]/10' : 'bg-[#16191f] border-[#2d333b]'
              }`}
            >
              {plan.highlight && (
                <span className="absolute -top-3 left-1/2 -translate-x-1/2 text-micro font-bold uppercase tracking-wider bg-[#c5a059] text-[#0f1115] px-3 py-1 rounded-full">
                  Más elegido
                </span>
              )}
              <h3 className="font-bold text-lg">{plan.name}</h3>
              <p className="text-xs text-[#e2e8f0]/70 mt-1 min-h-[32px]">{plan.description}</p>
              <p className="mt-5">
                <span className="font-display font-bold text-4xl">${plan.price}</span>
                <span className="text-sm text-[#e2e8f0]/70 ml-1">{plan.period}</span>
              </p>
              <p className="text-micro text-[#e2e8f0]/70 mt-1">o ${plan.annual} al año (2 meses gratis)</p>
              <ul className="mt-6 space-y-2.5 flex-1">
                {plan.features.map((f) => (
                  <li key={f} className="flex items-start gap-2 text-sm text-[#e2e8f0]/80">
                    <Check className="w-4 h-4 text-[#c5a059] mt-0.5 shrink-0" /> {f}
                  </li>
                ))}
              </ul>
              <button
                onClick={startOnboarding}
                className={`mt-8 w-full font-bold text-sm py-3.5 rounded-xl transition-colors ${
                  plan.highlight ? 'bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115]' : 'border border-[#2d333b] hover:border-[#c5a059]/50 text-[#e2e8f0]'
                }`}
              >
                {hasBusiness ? 'Ir a mi panel' : plan.cta}
              </button>
            </motion.div>
          ))}
        </div>
        <p className="text-center text-sm text-[#e2e8f0]/70 mt-8">
          {ENTERPRISE_NOTE}{' '}
          <button onClick={scrollToContact} className="text-[#c5a059] font-bold hover:underline">Contáctanos</button>
        </p>
      </section>

      {/* FAQ */}
      <section className="bg-[#13161c] border-y border-[#2d333b]">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-20">
          <motion.h2 {...fadeUp} className="font-display font-bold text-3xl tracking-tight text-center">Preguntas frecuentes</motion.h2>
          <div className="mt-10 divide-y divide-[#2d333b] border-y border-[#2d333b]">
            {FAQS.map((f, i) => (
              <div key={f.q}>
                <button
                  onClick={() => setOpenFaq(openFaq === i ? null : i)}
                  className="w-full flex items-center justify-between gap-4 py-5 text-left"
                  aria-expanded={openFaq === i}
                >
                  <span className="font-semibold text-sm sm:text-base">{f.q}</span>
                  <ChevronDown className={`w-4 h-4 text-[#c5a059] shrink-0 transition-transform ${openFaq === i ? 'rotate-180' : ''}`} />
                </button>
                {openFaq === i && <p className="pb-5 text-sm text-[#e2e8f0]/65 leading-relaxed">{f.a}</p>}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* CONTACTO */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 lg:py-28 grid lg:grid-cols-2 gap-12 items-start" id="contacto">
        <motion.div {...fadeUp} className="space-y-5">
          <h2 className="font-display font-bold text-3xl sm:text-4xl tracking-tight">¿Prefieres que te ayudemos a configurarlo?</h2>
          <p className="text-[#e2e8f0]/70 leading-relaxed">
            Déjanos tus datos y un asesor te muestra ReservasEC con tu propio negocio, sin compromiso.
          </p>
          <a
            href={`https://wa.me/${WHATSAPP_SALES}?text=${encodeURIComponent('Hola, tengo un negocio y quiero conocer ReservasEC')}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 bg-[#25D366] hover:bg-[#3ee07b] text-[#0f1115] font-bold text-sm px-5 py-3 rounded-xl"
          >
            <MessageCircle className="w-4 h-4" /> Escríbenos por WhatsApp
          </a>
          <button onClick={onGoToCatalog} className="block text-xs text-[#e2e8f0]/70 hover:text-[#c5a059]">
            Ver cómo se ven los negocios en el catálogo →
          </button>
        </motion.div>
        <motion.div {...fadeUp} className="bg-[#1c2128] border border-[#2d333b] rounded-2xl p-6 sm:p-8 shadow-2xl">
          <LeadForm />
        </motion.div>
      </section>

      {showOnboarding && (
        <OnboardingModal
          onClose={() => setShowOnboarding(false)}
          onCreated={async () => {
            setShowOnboarding(false);
            await onBusinessCreated();
          }}
        />
      )}
    </div>
  );
}
