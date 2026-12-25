import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, User, LogOut, Shield, Briefcase, Menu, X, Building, TrendingUp, ClipboardList, Settings, Users, FolderTree, Eye, EyeOff, CreditCard, Clock, Store, Inbox, Landmark, Building2, BadgeCheck, Wallet } from 'lucide-react';
import { Profile, Business } from '../types';
import type { AdminTab, SuperadminTab } from '../App';
import { motion, AnimatePresence } from 'motion/react';
import { apiFetch, db, formatErrorMessage, isSupabaseConfigured, supabase } from '../lib/db';

interface HeaderProps {
  currentUser: Profile | null;
  setCurrentUser: (user: Profile | null) => void;
  businesses: Business[];
  onNavigate: (view: 'catalog' | 'admin' | 'superadmin' | 'my-appointments' | string) => void;
  currentView: string;
  showSidebar: boolean;
  setShowSidebar: (show: boolean) => void;
  adminTab: AdminTab;
  setAdminTab: (tab: AdminTab) => void;
  superadminTab: SuperadminTab;
  setSuperadminTab: (tab: SuperadminTab) => void;
}

export default function Header({ 
  currentUser, 
  setCurrentUser, 
  businesses, 
  onNavigate, 
  currentView,
  showSidebar,
  setShowSidebar,
  adminTab,
  setAdminTab,
  superadminTab,
  setSuperadminTab
}: HeaderProps) {
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup' | 'recover'>('login');
  const [emailInput, setEmailInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [selectedBizForAdmin, setSelectedBizForAdmin] = useState('');
  const [isMobile, setIsMobile] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [recoverSent, setRecoverSent] = useState(false);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 640);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Permite abrir el modal de acceso desde cualquier vista (landing, reservas, pagos)
  useEffect(() => {
    const openAuth = (event: Event) => {
      const mode = (event as CustomEvent).detail?.mode;
      setAuthMode(mode === 'signup' || mode === 'recover' ? mode : 'login');
      setShowAuthModal(true);
    };
    window.addEventListener('reservasec:open-auth', openAuth);
    return () => window.removeEventListener('reservasec:open-auth', openAuth);
  }, []);

  useEffect(() => {
    if (!showAuthModal) {
      setAuthError(null);
      setRecoverSent(false);
      setEmailInput('');
      setPasswordInput('');
      setNameInput('');
      setShowPassword(false);
    }
  }, [showAuthModal]);

  const switchAuthMode = (mode: 'login' | 'signup' | 'recover') => {
    setAuthMode(mode);
    setAuthError(null);
    setRecoverSent(false);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailInput || authBusy) return;
    setAuthBusy(true);
    try {
      if (authMode === 'recover') {
        setAuthError(null);
        await apiFetch('/api/auth/recover', { body: { email: emailInput } });
        setRecoverSent(true);
      } else {
        await submitCredentials();
      }
    } catch (err) {
      setAuthError(formatErrorMessage(err));
    } finally {
      setAuthBusy(false);
    }
  };

  const submitCredentials = async () => {
    setAuthError(null);

    let authSuccess = false;

    // 1. Intentar autenticación con Supabase si está disponible
    if (isSupabaseConfigured && supabase) {
      try {
        if (authMode === 'login') {
          const { data: authData, error: authErr } = await supabase.auth.signInWithPassword({
            email: emailInput,
            password: passwordInput
          });

          if (authErr) {
            throw authErr;
          }

          if (authData.user) {
            const { data: profile } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', authData.user.id)
              .maybeSingle();

            if (profile) {
              setCurrentUser(profile);
            } else {
              const email = authData.user.email || emailInput;
              const newProfile: Profile = {
                id: authData.user.id,
                email,
                full_name: email.split('@')[0],
                role: 'client',
                business_id: undefined,
                created_at: new Date().toISOString()
              };
              const created = await db.createProfile(newProfile);
              setCurrentUser(created);
            }
            authSuccess = true;
          }
        } else {
          // Registro en Supabase Auth
          const { data: authData, error: authErr } = await supabase.auth.signUp({
            email: emailInput,
            password: passwordInput,
            options: {
              data: {
                full_name: nameInput || emailInput.split('@')[0]
              }
            }
          });

          if (authErr) {
            throw authErr;
          }

          if (authData.user) {
            const email = emailInput;
            const { data: profile } = await supabase
              .from('profiles')
              .select('*')
              .eq('id', authData.user.id)
              .maybeSingle();

            let finalProfile: Profile;
            if (profile) {
              finalProfile = profile;
            } else {
              const profileData: Profile = {
                id: authData.user.id,
                email,
                full_name: nameInput || email.split('@')[0],
                role: 'client',
                business_id: undefined,
                created_at: new Date().toISOString()
              };
              const created = await db.createProfile(profileData);
              finalProfile = created;
            }

            setCurrentUser(finalProfile);
            authSuccess = true;

            // Si Supabase exige confirmar el correo, no hay sesión aún: avisar en lugar de "entrar"
            if (!authData.session) {
              setCurrentUser(null);
              setAuthMode('login');
              setAuthError('Te enviamos un correo de confirmación. Confírmalo y luego inicia sesión.');
              return;
            }

            apiFetch('/api/notify/welcome', { body: {} }).catch(() => undefined);
          }
        }
      } catch (err: any) {
        console.warn('Error de autenticación:', err);
        const errStr = (err.message || String(err)).toLowerCase();
        let displayError = formatErrorMessage(err) || 'Error al autenticar';
        if (errStr.includes('already registered') || errStr.includes('already exists')) {
          displayError = 'Ese correo ya tiene una cuenta. Inicia sesión o recupera tu contraseña.';
        } else if (errStr.includes('invalid login credentials')) {
          displayError = 'El correo o la contraseña no son correctos.';
        } else if (errStr.includes('signup is disabled')) {
          displayError = 'El registro de nuevos usuarios está temporalmente deshabilitado.';
        } else if (errStr.includes('email not confirmed')) {
          displayError = 'Por favor, confirma tu correo electrónico antes de iniciar sesión.';
        } else if (errStr.includes('password should be')) {
          displayError = 'La contraseña debe tener al menos 6 caracteres.';
        } else if (errStr.includes('security purposes') || errStr.includes('rate limit')) {
          displayError = 'Hiciste varios intentos seguidos. Espera un momento y prueba de nuevo.';
        }
        setAuthError(displayError);
        return;
      }
    } else {
      setAuthError('El servicio de autenticación no está configurado.');
      return;
    }

    if (authSuccess) {
      setShowAuthModal(false);
      setEmailInput('');
      setPasswordInput('');
      setNameInput('');
      setShowPassword(false);
    }
  };

  const handleLogout = async () => {
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.auth.signOut();
      } catch (err) {
        console.error('Error al cerrar sesión en Supabase:', err);
      }
    }
    // Limpiar toda la información de autenticación del estado al cerrar sesión
    setEmailInput('');
    setPasswordInput('');
    setNameInput('');
    setShowPassword(false);
    setCurrentUser(null);
    onNavigate('catalog');
  };

  return (
    <header className="sticky top-0 z-40 bg-[#0f1115]/95 backdrop-blur-md border-b border-[#2d333b] shadow-lg" id="main-header">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <div className="flex items-center gap-2 sm:gap-4">
            {/* Botón de Hamburguesa */}
            <button
              onClick={() => setShowSidebar(true)}
              className="p-2 -ml-2 rounded-lg text-[#e2e8f0]/80 hover:text-[#c5a059] hover:bg-white/5 transition-colors cursor-pointer flex items-center justify-center border border-transparent hover:border-[#2d333b]"
              title="Abrir Menú de Navegación"
              id="hamburger-menu-btn"
            >
              <Menu className="w-5.5 h-5.5 sm:w-6 sm:h-6" />
            </button>

            {/* Logo */}
            <div 
              className="flex items-center gap-1.5 sm:gap-2.5 cursor-pointer" 
              onClick={() => onNavigate('catalog')}
              id="header-logo-container"
            >
              <div className="bg-[#c5a059] text-[#0f1115] p-1.5 sm:p-2 rounded-lg flex items-center justify-center shadow-md shrink-0">
                <Calendar className="w-4 sm:w-5 h-4 sm:h-5" />
              </div>
              <div className="min-w-0">
                <span className="font-display italic font-bold text-base sm:text-xl tracking-tight text-[#c5a059] block">ReservasEC</span>
              </div>
            </div>
          </div>

          {/* Indicador de Usuario o Botón Ingresar (Derecha del Header) */}
          <div className="flex items-center gap-3">
            {currentView !== 'landing' && (
              <button
                onClick={() => onNavigate('landing')}
                className="hidden md:flex items-center gap-1.5 text-xs font-semibold text-[#e2e8f0]/70 hover:text-[#c5a059] transition-colors cursor-pointer"
                id="header-business-link"
              >
                <Store className="w-3.5 h-3.5" />
                <span>¿Tienes un negocio?</span>
              </button>
            )}
            {currentUser ? (
              <button 
                onClick={() => setShowSidebar(true)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#2d333b] hover:border-[#c5a059]/40 bg-white/5 text-xs text-[#e2e8f0]/80 hover:text-[#c5a059] transition-all cursor-pointer"
              >
                <div className="w-5 h-5 rounded-full bg-[#c5a059]/20 flex items-center justify-center text-[#c5a059] font-bold text-micro font-mono shrink-0">
                  {currentUser.full_name.charAt(0).toUpperCase()}
                </div>
                <span className="hidden sm:inline font-semibold text-[#e2e8f0]/90 truncate max-w-[120px]">{currentUser.full_name}</span>
              </button>
            ) : (
              <button
                onClick={() => { setAuthMode('login'); setShowAuthModal(true); }}
                className="flex items-center gap-1.5 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider px-3.5 py-2 rounded-lg transition-all shadow-md cursor-pointer"
                id="login-trigger-btn"
              >
                <User className="w-3.5 h-3.5" />
                <span>Ingresar</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* MENÚ HAMBURGUESA LATERAL (SOBREPUESTO A TODO RENDERIZADO EN PORTAL) */}
      {createPortal(
        <AnimatePresence>
          {showSidebar && (
            <>
              {/* Fondo oscuro overlay */}
              <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="fixed inset-0 bg-black/75 z-[9998] backdrop-blur-xs cursor-pointer"
                onClick={() => setShowSidebar(false)}
                id="sidebar-overlay"
              />

              {/* Contenedor del Sidebar */}
              <motion.div 
                initial={isMobile ? { y: '-100%', x: 0 } : { x: '-100%', y: 0 }}
                animate={isMobile ? { y: 0, x: 0 } : { x: 0, y: 0 }}
                exit={isMobile ? { y: '-100%', x: 0 } : { x: '-100%', y: 0 }}
                transition={{ type: 'spring', damping: 25, stiffness: 220 }}
                className={
                  isMobile 
                    ? "fixed top-0 inset-x-0 w-full max-h-[92vh] bg-[#0f1115] border-b border-[#2d333b] z-[9999] shadow-2xl flex flex-col justify-between rounded-b-2xl overflow-hidden"
                    : "fixed inset-y-0 left-0 w-[320px] h-screen bg-[#0f1115] border-r border-[#2d333b]/80 z-[9999] shadow-2xl flex flex-col justify-between"
                }
                id="sidebar-menu-container"
              >
                {/* Sección Superior: Logo y Botón Cerrar */}
                <div className="p-4 sm:p-5 border-b border-[#2d333b]/80 flex justify-between items-center bg-[#13161c]/30">
                  <div className="flex items-center gap-2.5">
                    <div className="bg-[#c5a059] text-[#0f1115] p-1.5 rounded-lg flex items-center justify-center shadow-sm">
                      <Calendar className="w-4.5 h-4.5" />
                    </div>
                    <div>
                      <span className="font-display italic font-bold text-lg text-[#c5a059] block">ReservasEC</span>
                      <span className="block text-micro font-mono font-bold tracking-widest text-[#c5a059]/60 uppercase">Navegación</span>
                    </div>
                  </div>
                  <button
                    onClick={() => setShowSidebar(false)}
                    className="p-1.5 rounded-lg text-[#e2e8f0]/70 hover:text-red-400 hover:bg-white/5 transition-colors cursor-pointer border border-transparent hover:border-[#2d333b]"
                    title="Cerrar menú"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

              {/* Cuerpo del Sidebar */}
              <div className="flex-grow overflow-y-auto p-4 sm:p-5 space-y-5 sm:space-y-6 scrollbar-none">
                {/* Card de Usuario Activo o Prompt de Ingreso */}
                {currentUser ? (
                  <div className="bg-[#16191f] border border-[#2d333b]/80 rounded-xl p-3.5 sm:p-4 text-center space-y-1.5 shadow-lg">
                    <span className="block text-xs font-bold text-[#e2e8f0] truncate">{currentUser.full_name}</span>
                    <span className="inline-block bg-[#c5a059]/10 text-[#c5a059] text-micro font-bold px-2.5 py-0.5 rounded border border-[#c5a059]/20 uppercase tracking-wide">
                      {currentUser.role}
                    </span>
                  </div>
                ) : (
                  <div className="bg-[#16191f] border border-[#2d333b]/80 rounded-xl p-3.5 sm:p-4 text-center space-y-2.5 shadow-lg">
                    <p className="text-micro text-[#e2e8f0]/70">Inicia sesión para gestionar tus citas.</p>
                    <button
                      onClick={() => { setAuthMode('login'); setShowAuthModal(true); setShowSidebar(false); }}
                      className="w-full flex items-center justify-center gap-1.5 bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider py-2.5 rounded-lg transition-all cursor-pointer shadow-md"
                    >
                      <User className="w-3.5 h-3.5" />
                      <span>Iniciar Sesión</span>
                    </button>
                  </div>
                )}

                {/* Enlaces de Navegación */}
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <span className="text-micro font-bold text-[#e2e8f0]/70 uppercase tracking-wider block mb-1 px-1">Navegación Principal</span>
                    
                    <button
                      onClick={() => { onNavigate('catalog'); setShowSidebar(false); }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 sm:py-3 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                        currentView === 'catalog' || currentView.startsWith('business:')
                          ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                          : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                      }`}
                    >
                      <Building className="w-4 h-4 shrink-0 text-[#c5a059]" />
                      <span>Catálogo de Empresas</span>
                    </button>

                    <button
                      onClick={() => { onNavigate('landing'); setShowSidebar(false); }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 sm:py-3 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                        currentView === 'landing'
                          ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                          : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                      }`}
                    >
                      <Store className="w-4 h-4 shrink-0 text-[#c5a059]" />
                      <span>ReservasEC para Negocios</span>
                    </button>

                    {currentUser && (
                      <button
                        onClick={() => { onNavigate('my-appointments'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2.5 sm:py-3 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'my-appointments'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <Calendar className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Mis Reservas</span>
                      </button>
                    )}
                  </div>

                  {/* Panel de Control de Negocio (Admin) */}
                  {currentUser && (currentUser.role === 'admin' || currentUser.role === 'branch_admin' || currentUser.role === 'superadmin' || currentUser.role === 'professional') && (
                    <div className="space-y-1 pt-3 border-t border-[#2d333b]/40">
                      <span className="text-micro font-bold text-[#c5a059] uppercase tracking-wider block mb-1.5 px-1 flex items-center gap-1">
                        <Briefcase className="w-3.5 h-3.5 text-[#c5a059]" />
                        <span>{currentUser.role === 'professional' ? 'Panel de Profesional' : currentUser.role === 'branch_admin' ? 'Panel de Sucursal' : 'Panel de Negocio'}</span>
                      </span>

                      {currentUser.role !== 'professional' && (
                        <button
                          onClick={() => { onNavigate('admin'); setAdminTab('analytics'); setShowSidebar(false); }}
                          className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                            currentView === 'admin' && adminTab === 'analytics'
                              ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                              : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                          }`}
                        >
                          <TrendingUp className="w-4 h-4 shrink-0 text-[#c5a059]" />
                          <span>Analíticas & Métricas</span>
                        </button>
                      )}

                      <button
                        onClick={() => { onNavigate('admin'); setAdminTab('appointments'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'admin' && adminTab === 'appointments'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <ClipboardList className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>{currentUser.role === 'professional' ? 'Mis Citas & Fichas' : 'Control de Agenda'}</span>
                      </button>

                      {currentUser.role !== 'professional' && (
                        <>
                          {currentUser.role !== 'branch_admin' && (
                          <button
                            onClick={() => { onNavigate('admin'); setAdminTab('services'); setShowSidebar(false); }}
                            className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                              currentView === 'admin' && adminTab === 'services'
                                ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                                : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                            }`}
                          >
                            <Briefcase className="w-4 h-4 shrink-0 text-[#c5a059]" />
                            <span>Servicios</span>
                          </button>
                          )}

                          <button
                            onClick={() => { onNavigate('admin'); setAdminTab('professionals'); setShowSidebar(false); }}
                            className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                              currentView === 'admin' && adminTab === 'professionals'
                                ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                                : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                            }`}
                          >
                            <Users className="w-4 h-4 shrink-0 text-[#c5a059]" />
                            <span>Profesionales</span>
                          </button>

                          {currentUser.role !== 'branch_admin' && (
                          <button
                            onClick={() => { onNavigate('admin'); setAdminTab('info'); setShowSidebar(false); }}
                            className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                              currentView === 'admin' && adminTab === 'info'
                                ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                                : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                            }`}
                          >
                            <Settings className="w-4 h-4 shrink-0 text-[#c5a059]" />
                            <span>Perfil & Certificados</span>
                          </button>
                          )}

                          {([
                            { tab: 'branches', label: 'Sucursales', Icon: Building2 },
                            { tab: 'schedule', label: currentUser.role === 'branch_admin' ? 'Feriados' : 'Agenda & Equipo', Icon: Clock },
                            { tab: 'payments', label: 'Pagos PayPhone', Icon: CreditCard },
                            { tab: 'billing', label: 'Facturación SRI', Icon: Landmark },
                            { tab: 'plan', label: 'Mi Plan', Icon: BadgeCheck },
                          ] as const).filter(({ tab }) => currentUser.role !== 'branch_admin' || tab === 'schedule').map(({ tab, label, Icon }) => (
                            <button
                              key={tab}
                              onClick={() => { onNavigate('admin'); setAdminTab(tab); setShowSidebar(false); }}
                              className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                                currentView === 'admin' && adminTab === tab
                                  ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                                  : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                              }`}
                            >
                              <Icon className="w-4 h-4 shrink-0 text-[#c5a059]" />
                              <span>{label}</span>
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}

                  {/* Panel Súper Administrador Global */}
                  {currentUser && currentUser.role === 'superadmin' && (
                    <div className="space-y-1 pt-3 border-t border-[#2d333b]/40">
                      <span className="text-micro font-bold text-[#c5a059] uppercase tracking-wider block mb-1.5 px-1 flex items-center gap-1">
                        <Shield className="w-3.5 h-3.5 text-[#c5a059]" />
                        <span>Administración Global</span>
                      </span>

                      <button
                        onClick={() => { onNavigate('superadmin'); setSuperadminTab('dashboard'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'superadmin' && superadminTab === 'dashboard'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <TrendingUp className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Dashboard General</span>
                      </button>

                      <button
                        onClick={() => { onNavigate('superadmin'); setSuperadminTab('users'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'superadmin' && superadminTab === 'users'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <Users className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Gestión de Roles</span>
                      </button>

                      <button
                        onClick={() => { onNavigate('superadmin'); setSuperadminTab('categories'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'superadmin' && superadminTab === 'categories'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <FolderTree className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Categorías Globales</span>
                      </button>

                      <button
                        onClick={() => { onNavigate('superadmin'); setSuperadminTab('businesses'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'superadmin' && superadminTab === 'businesses'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <Building className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Alta de Negocios</span>
                      </button>

                      <button
                        onClick={() => { onNavigate('superadmin'); setSuperadminTab('leads'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'superadmin' && superadminTab === 'leads'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <Inbox className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Leads de Negocios</span>
                      </button>

                      <button
                        onClick={() => { onNavigate('superadmin'); setSuperadminTab('plan-billing'); setShowSidebar(false); }}
                        className={`w-full flex items-center gap-3 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer border text-left ${
                          currentView === 'superadmin' && superadminTab === 'plan-billing'
                            ? 'bg-[#c5a059]/10 text-[#c5a059] border-[#c5a059]/30 shadow-sm'
                            : 'text-[#e2e8f0]/70 hover:text-[#c5a059] hover:bg-white/5 border-transparent'
                        }`}
                      >
                        <Wallet className="w-4 h-4 shrink-0 text-[#c5a059]" />
                        <span>Cobro de Planes</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Footer del Sidebar: Botón de Cerrar Sesión abajo del todo */}
              <div className="p-4 border-t border-[#2d333b]/80 bg-[#13161c]/30 text-center">
                {currentUser ? (
                  <button
                    onClick={() => { handleLogout(); setShowSidebar(false); }}
                    className="w-full flex items-center justify-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg border border-red-500/20 transition-all cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 shrink-0" />
                    <span>Cerrar Sesión</span>
                  </button>
                ) : (
                  <span className="text-micro font-mono text-[#e2e8f0]/70 block">ReservasEC</span>
                )}
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>,
      document.body
    )}

      {/* Modal de Autenticación Integrado (Formulario Real de Ingreso / Registro) */}
      {showAuthModal && (
        <div className="fixed inset-0 top-0 left-0 w-screen h-screen z-[9999] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-[#16191f] rounded-xl shadow-2xl max-w-md w-full overflow-hidden border border-[#2d333b] animate-in zoom-in-95 duration-200">
            <div className="bg-[#0f1115] border-b border-[#2d333b] p-6 text-white">
              <h3 className="font-display italic font-bold text-xl text-[#c5a059]">
                {authMode === 'login' ? 'Iniciar sesión' : authMode === 'signup' ? 'Crear cuenta' : 'Recuperar contraseña'}
              </h3>
              <p className="text-[#e2e8f0]/70 text-xs mt-1">
                {authMode === 'login'
                  ? 'Ingresa para agendar o administrar tus citas.'
                  : authMode === 'signup'
                    ? 'Con una cuenta puedes reservar y ver tus citas.'
                    : 'Te enviamos un enlace para crear una contraseña nueva.'}
              </p>
            </div>
            
            <form onSubmit={handleAuthSubmit} className="p-6 space-y-4">
              {authError && (
                <p role="alert" className="bg-red-500/10 border border-red-500/40 rounded-lg p-3 text-sm text-red-200">{authError}</p>
              )}
              {recoverSent && (
                <p role="status" className="bg-emerald-500/10 border border-emerald-500/40 rounded-lg p-3 text-sm text-emerald-100 leading-relaxed">
                  Si ese correo tiene una cuenta, el enlace llega en unos minutos. Revisa también la carpeta de spam.
                </p>
              )}

              {authMode === 'signup' && (
                <div>
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase mb-1" htmlFor="auth-name">Nombre completo</label>
                  <input
                    id="auth-name"
                    autoComplete="name"
                    type="text"
                    required
                    placeholder="Ej. Juan Pérez"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    className="w-full bg-[#0f1115] border border-[#2d333b] rounded-lg p-2.5 text-sm text-[#e2e8f0] focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                  />
                </div>
              )}
              
              <div>
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase mb-1" htmlFor="auth-email">Correo electrónico</label>
                <input
                  id="auth-email"
                  autoComplete="email"
                  type="email"
                  required
                  placeholder="ejemplo@correo.com"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="w-full bg-[#0f1115] border border-[#2d333b] rounded-lg p-2.5 text-sm text-[#e2e8f0] focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                />
              </div>

              {authMode !== 'recover' && (
              <div>
                <label htmlFor="auth-password" className="block text-xs font-bold text-[#e2e8f0]/80 uppercase mb-1">{authMode === 'signup' ? 'Contraseña (mínimo 6 caracteres)' : 'Contraseña'}</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    required
                    id="auth-password"
                    autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                    value={passwordInput}
                    onChange={(e) => setPasswordInput(e.target.value)}
                    className="w-full bg-[#0f1115] border border-[#2d333b] rounded-lg p-2.5 pr-10 text-sm text-[#e2e8f0] focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-gray-400 hover:text-white cursor-pointer select-none"
                    id="toggle-password-visibility"
                    aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4 text-[#e2e8f0]/70 hover:text-[#c5a059]" />
                    ) : (
                      <Eye className="w-4 h-4 text-[#e2e8f0]/70 hover:text-[#c5a059]" />
                    )}
                  </button>
                </div>
              </div>
              )}

              {authMode === 'login' && (
                <button type="button" onClick={() => switchAuthMode('recover')} className="block ml-auto text-sm text-[#d4b36f] hover:underline font-medium py-1 cursor-pointer">
                  Olvidé mi contraseña
                </button>
              )}

              {authMode === 'signup' && (
                <p className="text-xs text-[#e2e8f0]/80 leading-relaxed">
                  Al crear tu cuenta aceptas los{' '}
                  <a href="/terminos" target="_blank" rel="noreferrer" className="text-[#d4b36f] underline">Términos de uso</a> y la{' '}
                  <a href="/privacidad" target="_blank" rel="noreferrer" className="text-[#d4b36f] underline">Política de privacidad</a>.
                </p>
              )}

              <button
                type="submit"
                disabled={authBusy}
                className="w-full bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold uppercase tracking-wider text-xs py-2.5 rounded-lg transition-colors mt-2 shadow-md"
              >
                {authBusy ? 'Un momento…' : authMode === 'login' ? 'Entrar' : authMode === 'signup' ? 'Crear cuenta' : recoverSent ? 'Enviar otra vez' : 'Enviar enlace'}
              </button>

              <div className="text-center mt-4">
                <button
                  type="button"
                  onClick={() => switchAuthMode(authMode === 'login' ? 'signup' : 'login')}
                  className="text-xs text-[#c5a059] hover:underline font-medium"
                >
                  {authMode === 'login' 
                    ? '¿No tienes cuenta? Regístrate aquí' 
                    : authMode === 'signup' ? '¿Ya tienes cuenta? Inicia sesión' : 'Volver a iniciar sesión'}
                </button>
              </div>
            </form>
            
            <div className="bg-[#0f1115] px-6 py-3.5 border-t border-[#2d333b] flex justify-end">
              <button
                type="button"
                onClick={() => setShowAuthModal(false)}
                className="text-xs font-semibold text-[#e2e8f0]/70 hover:text-[#e2e8f0] transition-colors"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
