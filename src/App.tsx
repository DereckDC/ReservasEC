import React, { useState, useEffect, lazy, Suspense } from 'react';
import Header from './components/Header';
import Catalog from './components/Catalog';
import BusinessDetail from './components/BusinessDetail';
import { db, isSupabaseConfigured, supabase } from './lib/db';
import { useSeo } from './lib/seo';
import { HOME_SEO, LANDING_SEO } from './content/landing';
import { LEGAL_DOCUMENTS } from './content/legal';
import { showNotice } from './lib/dialogs';
import DialogHost from './components/DialogHost';
import { Profile, Business } from './types';

// Carga diferida: los paneles privados (gráficos, PDF, facturación) no pesan en el portal público
const AdminPanel = lazy(() => import('./components/AdminPanel'));
const SuperAdminPanel = lazy(() => import('./components/SuperAdminPanel'));
const ClientAppointments = lazy(() => import('./components/ClientAppointments'));
const LandingNegocios = lazy(() => import('./components/LandingNegocios'));
const PaymentResult = lazy(() => import('./components/PaymentResult'));
const PlanPaymentResult = lazy(() => import('./components/PlanPaymentResult'));
const LegalPage = lazy(() => import('./components/LegalPage'));
const ResetPassword = lazy(() => import('./components/ResetPassword'));
const MockCheckout = lazy(() => import('./components/MockCheckout'));

const ViewFallback = () => (
  <div className="max-w-7xl mx-auto px-4 py-24 text-center">
    <span className="font-mono text-xs text-slate-600">Cargando…</span>
  </div>
);

export type AdminTab = 'analytics' | 'appointments' | 'services' | 'professionals' | 'info' | 'branches' | 'schedule' | 'payments' | 'billing' | 'plan';
export type SuperadminTab = 'dashboard' | 'users' | 'categories' | 'businesses' | 'leads' | 'plan-billing';

// Rutas con significado propio (no pueden ser slugs de negocio)
const STATIC_ROUTES: Record<string, string> = {
  negocios: 'landing',
  'para-negocios': 'landing',
  'pago/respuesta': 'payment-result',
  'pago/resultado': 'payment-result', // ruta anterior
  'pago/simulado': 'payment-mock',
  'plan/respuesta': 'plan-result',
  privacidad: 'legal:privacidad',
  terminos: 'legal:terminos',
  restablecer: 'reset-password',
};

/** Token del correo "Olvidé mi contraseña" (#token=…). Se lee una vez y se quita de la barra de direcciones. */
const recoveryToken = (() => {
  if (window.location.pathname.replace(/\/$/, '') !== '/restablecer') return null;
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (window.location.hash) window.history.replaceState(null, '', '/restablecer');
  return token;
})();
import { AlertCircle, ShieldAlert, Sparkles } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

export default function App() {
  const [currentUser, setCurrentUser] = useState<Profile | null>(null);
  // Las vistas estáticas (landing, pagos) se resuelven de inmediato, sin esperar datos
  const [currentView, setCurrentView] = useState<string>(
    () => STATIC_ROUTES[window.location.pathname.replace(/^\/|\/$/g, '')] || 'catalog'
  );
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [superadminSelectedBusinessId, setSuperadminSelectedBusinessId] = useState<string>('');
  const [routeError, setRouteError] = useState<string | null>(null);
  const [sessionExpiredModal, setSessionExpiredModal] = useState<boolean>(false);

  // Estados de Navegación del Sidebar y Tablas Internas
  const [showSidebar, setShowSidebar] = useState<boolean>(false);
  const [adminTab, setAdminTab] = useState<AdminTab>('analytics');
  const [superadminTab, setSuperadminTab] = useState<SuperadminTab>('dashboard');
  const [isMobile, setIsMobile] = useState<boolean>(false);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 640);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const syncRoute = (bizList: Business[], userOverride?: Profile | null) => {
    // Intentar leer primero el pathname convencional para URLs limpias (/nombredelnegocio)
    let path = window.location.pathname.replace(/^\/|\/$/g, '');

    // Si no hay pathname convencional, caer en el hash para compatibilidad
    if (!path) {
      path = window.location.hash.replace(/^#\/?/, '').replace(/\/$/, '');
    }

    if (!path || path === 'catalog') {
      setCurrentView('catalog');
      return;
    }

    if (STATIC_ROUTES[path]) {
      setCurrentView(STATIC_ROUTES[path]);
      return;
    }

    const activeUser = userOverride !== undefined ? userOverride : currentUser;

    if (path === 'admin') {
      if (!activeUser || (activeUser.role !== 'admin' && activeUser.role !== 'branch_admin' && activeUser.role !== 'superadmin' && activeUser.role !== 'professional')) {
        showNotice("No tienes permiso para entrar a esa sección.", 'error');
        window.history.replaceState({ view: 'catalog' }, '', '/');
        setCurrentView('catalog');
        return;
      }
      setCurrentView('admin');
      return;
    }

    if (path === 'superadmin') {
      if (!activeUser || activeUser.role !== 'superadmin') {
        showNotice("No tienes permiso para entrar a esa sección.", 'error');
        window.history.replaceState({ view: 'catalog' }, '', '/');
        setCurrentView('catalog');
        return;
      }
      setCurrentView('superadmin');
      return;
    }

    if (path === 'my-appointments') {
      setCurrentView('my-appointments');
      return;
    }

    // Comprobar si es un slug de negocio válido
    const [bizSlug, branchSlug, ...rest] = path.split('/');
    const found = rest.length === 0 ? bizList.find(b => b.slug === bizSlug) : undefined;
    if (found) {
      setCurrentView(`business:${found.slug}${branchSlug ? `/${branchSlug}` : ''}`);
    } else {
      // No es un slug de negocio válido. Abrir el modal de error y redireccionar limpiamente.
      setRouteError(path);
      window.history.replaceState({ view: 'catalog' }, '', '/');
      setCurrentView('catalog');
    }
  };

  /** Obtiene el perfil del usuario con sesión activa en Supabase (fuente de verdad, no localStorage). */
  const fetchSessionProfile = async (): Promise<Profile | null> => {
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user.id;
    if (!userId) return null;
    return db.getProfileById(userId);
  };

  /** Recarga el perfil (p. ej. después de crear un negocio, el rol cambia a admin). */
  const refreshCurrentUser = async () => {
    const profile = await fetchSessionProfile();
    handleSetCurrentUser(profile);
    const bizList = await db.getBusinesses();
    setBusinesses(bizList);
    return profile;
  };

  // Inicializar cargando negocios para la cabecera / ruteo general
  const loadInitialState = async () => {
    try {
      setLoading(true);
      const activeUser = await fetchSessionProfile();
      setCurrentUser(activeUser);
      if (!activeUser) localStorage.removeItem('sincrocitas_current_user');

      // Con sesión, RLS también devuelve los negocios ocultos que el usuario administra
      const bizList = await db.getBusinesses();
      setBusinesses(bizList);

      if (bizList.length > 0) {
        setSuperadminSelectedBusinessId(bizList[0].id);
      }

      // Sincronizar ruta inicial con la lista cargada
      syncRoute(bizList, activeUser);
    } catch (err) {
      console.error('Error al inicializar aplicación:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialState();

    // Mantener el estado sincronizado con Supabase Auth (cierre de sesión en otra pestaña, token revocado…)
    const subscription = supabase?.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setCurrentUser(null);
        localStorage.removeItem('sincrocitas_current_user');
      }
    });

    // Comprobar si la sesión previa expiró por inactividad
    const expired = localStorage.getItem('sincrocitas_session_expired');
    if (expired === 'true') {
      localStorage.removeItem('sincrocitas_session_expired');
      setSessionExpiredModal(true);
    }
    return () => subscription?.data.subscription.unsubscribe();
  }, []);

  // Detector de inactividad para cierre de sesión automático (Orientado a producción real)
  useEffect(() => {
    if (!currentUser) {
      // Limpiar rastro de actividad si no hay usuario activo
      localStorage.removeItem('sincrocitas_last_activity');
      return;
    }

    const INACTIVITY_LIMIT = 15 * 60 * 1000; // 15 minutos (estándar de producción)
    let intervalId: any;
    let timeoutId: any;

    // Inicializar o restablecer marca de tiempo en localStorage
    if (!localStorage.getItem('sincrocitas_last_activity')) {
      localStorage.setItem('sincrocitas_last_activity', Date.now().toString());
    }

    const performLogout = async () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);

      console.log('Sesión cerrada automáticamente por inactividad.');

      if (isSupabaseConfigured && supabase) {
        try {
          await supabase.auth.signOut();
        } catch (err) {
          console.error('Error signing out due to inactivity:', err);
        }
      }
      handleSetCurrentUser(null);
      localStorage.setItem('sincrocitas_session_expired', 'true');
      window.location.reload();
    };

    const checkInactivity = () => {
      const lastActivityStr = localStorage.getItem('sincrocitas_last_activity');
      if (lastActivityStr) {
        const lastActivity = parseInt(lastActivityStr, 10);
        const now = Date.now();
        if (now - lastActivity >= INACTIVITY_LIMIT) {
          performLogout();
          return true; // Expirado
        }
      }
      return false; // No expirado
    };

    const updateActivity = () => {
      // Primero verificar si ya expiró
      if (checkInactivity()) return;

      // Si no ha expirado, actualizar la marca de tiempo de actividad
      localStorage.setItem('sincrocitas_last_activity', Date.now().toString());

      // Reiniciar temporizador local por si acaso
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        checkInactivity();
      }, INACTIVITY_LIMIT);
    };

    // Registrar eventos de interacción para actualizar actividad y revisar expiración
    const events = ['mousedown', 'mousemove', 'keypress', 'keydown', 'scroll', 'wheel', 'touchstart', 'click'];
    events.forEach(event => {
      window.addEventListener(event, updateActivity, { passive: true });
    });

    // Comprobar inactividad al enfocar la pestaña (en caso de suspensión del navegador)
    window.addEventListener('focus', checkInactivity);

    // Comprobación periódica pasiva (cada 5 segundos) por seguridad
    intervalId = setInterval(checkInactivity, 5000);

    // Primera comprobación inmediata al iniciar/cambiar de usuario
    checkInactivity();

    // Iniciar el timeout local inicial
    timeoutId = setTimeout(() => {
      checkInactivity();
    }, INACTIVITY_LIMIT);

    // Limpieza al desmontar o cuando cambie el usuario
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
      events.forEach(event => {
        window.removeEventListener(event, updateActivity);
      });
      window.removeEventListener('focus', checkInactivity);
    };
  }, [currentUser]);

  // Escuchar eventos popstate y hashchange para una navegación totalmente sincronizada y fluida
  useEffect(() => {
    const handleNavigationEvent = () => {
      syncRoute(businesses, currentUser);
    };
    window.addEventListener('popstate', handleNavigationEvent);
    window.addEventListener('hashchange', handleNavigationEvent);
    return () => {
      window.removeEventListener('popstate', handleNavigationEvent);
      window.removeEventListener('hashchange', handleNavigationEvent);
    };
  }, [businesses, currentUser]);

  // Guardar usuario activo en localstorage para persistencia de sesión ligera
  const handleSetCurrentUser = (user: Profile | null) => {
    const justLoggedIn = Boolean(user && !currentUser);
    setCurrentUser(user);
    // Al iniciar sesión, el personal del negocio va directo a su panel (no se queda en el catálogo)
    if (justLoggedIn && user) {
      if (user.role === 'admin' || user.role === 'branch_admin') goToAdminPanel('analytics');
      else if (user.role === 'professional') goToAdminPanel('appointments');
    }
    if (user) {
      localStorage.setItem('sincrocitas_current_user', JSON.stringify(user));
      localStorage.removeItem('sincrocitas_logged_out');
    } else {
      localStorage.removeItem('sincrocitas_current_user');
      localStorage.setItem('sincrocitas_logged_out', 'true');
    }
  };

  const handleNavigate = (view: string) => {
    // Si intentan ir a admin y no tienen privilegios, alertar y desviar
    if (view === 'admin' && (!currentUser || (currentUser.role !== 'admin' && currentUser.role !== 'branch_admin' && currentUser.role !== 'superadmin' && currentUser.role !== 'professional'))) {
      showNotice("No tienes permiso para entrar a esa sección.", 'error');
      view = 'catalog';
    }
    // Si intentan ir a superadmin y no tienen privilegios, alertar y desviar
    if (view === 'superadmin' && (!currentUser || currentUser.role !== 'superadmin')) {
      showNotice("No tienes permiso para entrar a esa sección.", 'error');
      view = 'catalog';
    }

    setCurrentView(view);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Sincronizar URL del navegador usando rutas limpias convencionales (sin /#/)
    let newPath = '/';
    if (view === 'catalog') {
      newPath = '/';
    } else if (view === 'admin') {
      newPath = '/admin';
    } else if (view === 'superadmin') {
      newPath = '/superadmin';
    } else if (view === 'my-appointments') {
      newPath = '/my-appointments';
    } else if (view === 'landing') {
      newPath = '/negocios';
    } else if (view.startsWith('legal:')) {
      newPath = `/${view.split(':')[1]}`;
    } else if (view.startsWith('business:')) {
      const slug = view.split(':')[1];
      newPath = `/${slug}`;
    }

    if (window.location.pathname !== newPath) {
      window.history.pushState({ view }, '', newPath);
    }
  };

  /** Abre el modal de acceso del Header (login o registro). */
  const openAuthModal = (mode: 'login' | 'signup' | 'recover' = 'login') => {
    window.dispatchEvent(new CustomEvent('reservasec:open-auth', { detail: { mode } }));
  };

  /** Navega al panel de negocio sin depender del estado previo (útil tras crear un negocio). */
  const goToAdminPanel = (tab: AdminTab = 'analytics') => {
    setAdminTab(tab);
    setCurrentView('admin');
    if (window.location.pathname !== '/admin') {
      window.history.pushState({ view: 'admin' }, '', '/admin');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // SEO en navegaciones internas (la primera carga ya viene del servidor). La página del negocio gestiona la suya.
  const legalDoc = currentView.startsWith('legal:') ? LEGAL_DOCUMENTS[currentView.split(':')[1]] : null;
  useSeo(
    legalDoc
      ? { title: `${legalDoc.title} | ReservasEC`, description: legalDoc.description, path: legalDoc.path }
      : currentView === 'catalog'
      ? { title: HOME_SEO.title, description: HOME_SEO.description, path: '/' }
      : currentView === 'landing'
        ? { title: LANDING_SEO.title, description: LANDING_SEO.description, path: '/negocios' }
        : { title: 'ReservasEC', noindex: true, skip: currentView.startsWith('business:') }
  );

  const STATIC_VIEWS = ['landing', 'payment-result', 'payment-mock', 'plan-result', 'reset-password', 'legal:privacidad', 'legal:terminos'];
  const sidebarOpenOffsetClass = (showSidebar && !isMobile) ? "sm:pl-[320px]" : "pl-0";

  return (
    <div className={`min-h-screen bg-slate-50 flex flex-col font-sans antialiased transition-all duration-300 ease-in-out ${sidebarOpenOffsetClass}`} id="app-root-container">
      {/* Header General */}
      <Header
        currentUser={currentUser}
        setCurrentUser={handleSetCurrentUser}
        businesses={businesses}
        onNavigate={handleNavigate}
        currentView={currentView}
        showSidebar={showSidebar}
        setShowSidebar={setShowSidebar}
        adminTab={adminTab}
        setAdminTab={setAdminTab}
        superadminTab={superadminTab}
        setSuperadminTab={setSuperadminTab}
      />

      {/* Enrutador de Contenido Principal */}
      <main className="flex-grow pb-16">
        {loading && !STATIC_VIEWS.includes(currentView) ? (
          <div className="max-w-7xl mx-auto px-4 py-24 text-center">
            <span className="font-mono text-xs text-slate-600">Cargando…</span>
          </div>
        ) : (
          <Suspense fallback={<ViewFallback />}>
            {/* VISTA: CATÁLOGO / DIRECTORIO */}
            {currentView === 'catalog' && (
              <Catalog
                onSelectBusiness={(slug) => handleNavigate(`business:${slug}`)}
                onOpenLanding={() => handleNavigate('landing')}
              />
            )}

            {/* VISTA: LANDING PARA DUEÑOS DE LOCALES */}
            {currentView === 'landing' && (
              <LandingNegocios
                currentUser={currentUser}
                onRequireAuth={(mode) => openAuthModal(mode)}
                onGoToCatalog={() => handleNavigate('catalog')}
                onGoToAdmin={goToAdminPanel}
                onBusinessCreated={async () => {
                  await refreshCurrentUser();
                  goToAdminPanel('info');
                }}
              />
            )}

            {legalDoc && <LegalPage document={legalDoc} onBack={() => handleNavigate('catalog')} />}

            {currentView === 'reset-password' && (
              <ResetPassword
                token={recoveryToken}
                onDone={async () => {
                  handleNavigate('catalog');
                  await refreshCurrentUser();
                  showNotice('Contraseña guardada. Ya iniciaste sesión.', 'success');
                }}
                onRequestNew={() => {
                  handleNavigate('catalog');
                  openAuthModal('recover');
                }}
              />
            )}

            {/* VISTAS DE PAGO */}
            {currentView === 'payment-result' && (
              <PaymentResult onNavigate={handleNavigate} />
            )}
            {currentView === 'plan-result' && (
              <PlanPaymentResult onGoToPlan={() => goToAdminPanel('plan')} />
            )}
            {currentView === 'payment-mock' && (
              <MockCheckout currentUser={currentUser} onNavigate={handleNavigate} onRequireAuth={() => openAuthModal('login')} />
            )}

            {/* VISTA: DETALLES DE UN NEGOCIO */}
            {currentView.startsWith('business:') && (
              <BusinessDetail
                slug={currentView.split(':')[1].split('/')[0]}
                branchSlug={currentView.split(':')[1].split('/')[1]}
                onBranchChange={(branch) => {
                  const bizSlug = currentView.split(':')[1].split('/')[0];
                  const view = `business:${bizSlug}/${branch}`;
                  setCurrentView(view);
                  window.history.replaceState({ view }, '', `/${bizSlug}/${branch}`);
                }}
                currentUser={currentUser}
                onBack={() => handleNavigate('catalog')}
                onRequireAuth={() => openAuthModal('login')}
                onSuccessBooking={() => handleNavigate('my-appointments')}
              />
            )}

            {/* VISTA: MIS RESERVAS (CLIENTE) */}
            {currentView === 'my-appointments' && currentUser && (
              <ClientAppointments
                currentUser={currentUser}
                onNavigateBack={() => handleNavigate('catalog')}
              />
            )}

            {/* VISTA: PANEL DE ADMINISTRADOR DE NEGOCIO */}
            {currentView === 'admin' && currentUser && (currentUser.role === 'admin' || currentUser.role === 'branch_admin' || currentUser.role === 'superadmin' || currentUser.role === 'professional') && (
              <AdminPanel
                businessId={currentUser.role === 'superadmin' ? superadminSelectedBusinessId : (currentUser.business_id || '')}
                currentUser={currentUser}
                onNavigateBack={() => handleNavigate('catalog')}
                activeTab={adminTab}
                setActiveTab={setAdminTab}
                onChangeBusinessId={(id) => setSuperadminSelectedBusinessId(id)}
              />
            )}

            {/* CONTROL DE SEGURIDAD EXCESO DE PRIVILEGIO */}
            {currentView === 'admin' && (!currentUser || (currentUser.role !== 'admin' && currentUser.role !== 'branch_admin' && currentUser.role !== 'superadmin' && currentUser.role !== 'professional')) && (
              <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
                <ShieldAlert className="w-12 h-12 text-red-600 mx-auto" />
                <h2 className="font-display font-bold text-xl text-slate-900">Acceso Denegado</h2>
                <p className="text-xs text-slate-500">No cuentas con privilegios de Administrador ni Profesional.</p>
                <button onClick={() => handleNavigate('catalog')} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer">
                  Ir al Inicio
                </button>
              </div>
            )}

            {/* VISTA: SUPER ADMINISTRADOR GLOBAL */}
            {currentView === 'superadmin' && currentUser && currentUser.role === 'superadmin' && (
              <SuperAdminPanel
                onNavigateBack={() => handleNavigate('catalog')}
                activeTab={superadminTab}
                setActiveTab={setSuperadminTab}
              />
            )}

            {/* CONTROL DE SEGURIDAD EXCESO DE PRIVILEGIO SUPERADMIN */}
            {currentView === 'superadmin' && (!currentUser || currentUser.role !== 'superadmin') && (
              <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
                <ShieldAlert className="w-12 h-12 text-red-600 mx-auto" />
                <h2 className="font-display font-bold text-xl text-slate-900">Acceso Denegado</h2>
                <p className="text-xs text-slate-500">No cuentas con privilegios de Súper Administrador Global.</p>
                <button onClick={() => handleNavigate('catalog')} className="bg-slate-900 text-white px-4 py-2 rounded-lg text-xs font-semibold">
                  Ir al Inicio
                </button>
              </div>
            )}
          </Suspense>
        )}
      </main>

      {/* Footer Minimalista */}
      <footer className="bg-white border-t border-slate-200 py-6" id="app-footer">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row justify-center items-center gap-x-6 gap-y-3 text-sm text-slate-700">
          <p className="font-semibold text-center">&copy; 2026 ReservasEC - Maqyasoft</p>
          <nav className="flex gap-6" aria-label="Información legal">
            {Object.entries(LEGAL_DOCUMENTS).map(([key, doc]) => (
              <a
                key={key}
                href={doc.path}
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                  e.preventDefault();
                  handleNavigate(`legal:${key}`);
                }}
                className="py-1 underline underline-offset-4 hover:text-slate-950"
              >
                {doc.title}
              </a>
            ))}
          </nav>
        </div>
      </footer>

      <DialogHost />

      {/* Modal de Alerta de Ruta de Establecimiento Inexistente */}
      <AnimatePresence>
        {routeError && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in" id="route-error-modal">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className="bg-[#0f1115] border border-[#2d333b] rounded-2xl p-6 max-w-md w-full shadow-2xl text-center space-y-4"
            >
              <div className="w-12 h-12 bg-red-500/10 rounded-full flex items-center justify-center mx-auto border border-red-500/30">
                <AlertCircle className="w-6 h-6 text-red-500" />
              </div>

              <div className="space-y-1.5">
                <h3 className="font-display font-bold text-base text-white">No encontramos esa página</h3>
                <p className="text-xs text-[#e2e8f0]/70 leading-relaxed">
                  La dirección <span className="font-mono text-[#c5a059] bg-[#1c2128] px-1.5 py-0.5 rounded border border-[#2d333b]">"{routeError}"</span> no existe o el negocio no está recibiendo reservas.
                </p>
              </div>

              <p className="text-micro text-[#e2e8f0]/70 bg-[#1c2128]/50 p-2.5 rounded-lg border border-[#2d333b]/50">
                Puedes buscar otros negocios en el catálogo.
              </p>

              <button
                onClick={() => {
                  setRouteError(null);
                  handleNavigate('catalog');
                }}
                className="w-full bg-[#c5a059] hover:bg-[#b08d4a] active:bg-[#9c7d41] text-[#0f1115] font-bold text-xs py-3 rounded-xl transition-all cursor-pointer shadow-lg hover:shadow-[#c5a059]/10"
              >
                Ver el catálogo
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Modal de Alerta de Sesión Expirada por Inactividad (Seguridad de Producción) */}
      <AnimatePresence>
        {sessionExpiredModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in" id="session-expired-modal">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              transition={{ duration: 0.2 }}
              className="bg-[#0f1115] border border-[#2d333b] rounded-2xl p-6 max-w-md w-full shadow-2xl text-center space-y-5"
            >
              <div className="w-14 h-14 bg-amber-500/10 rounded-full flex items-center justify-center mx-auto border border-amber-500/30">
                <ShieldAlert className="w-7 h-7 text-amber-500 animate-pulse" />
              </div>

              <div className="space-y-2">
                <h3 className="font-display font-bold text-lg text-white">Cerramos tu sesión</h3>
                <p className="text-xs text-[#e2e8f0]/75 leading-relaxed">
                  Por tu seguridad y para proteger la confidencialidad de tu información, tu sesión ha sido cerrada automáticamente después de <span className="font-bold text-amber-400">15 minutos</span> sin interacción.
                </p>
              </div>

              <div className="text-micro text-[#e2e8f0]/70 bg-[#1c2128]/60 p-3 rounded-lg border border-[#2d333b]/50">
                Vuelve a iniciar sesión para continuar.
              </div>

              <button
                onClick={() => setSessionExpiredModal(false)}
                className="w-full bg-amber-500 hover:bg-amber-600 text-[#0f1115] font-bold text-xs py-3 rounded-xl transition-all cursor-pointer shadow-lg shadow-amber-500/10 active:scale-[0.98]"
              >
                Entendido
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
