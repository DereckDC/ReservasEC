import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import {
  Info, ArrowLeft, MapPin, Phone, Award, Image as ImageIcon, Check, Calendar as CalendarIcon, Briefcase, Clock,
  ChevronLeft, ChevronRight, FileText, Maximize2, Grid, X, ZoomIn, Eye, LocateFixed, Navigation, Loader2
} from 'lucide-react';
import { db } from '../lib/db';
import { Branch, BranchService, Business, Service, Professional, ProfessionalSchedule, Profile } from '../types';
import BookingCalendar, { BookingJumpStep, BookingProgress } from './BookingCalendar';
import { useSeo } from '../lib/seo';
import ReviewList from './ReviewList';
import { money } from '../lib/format';
import { branchPoint, directionsUrl, distanceKm, formatDistance, LatLng } from '../lib/geo';
import type { MapPoint } from './BranchMap';

// Leaflet pesa ~40 KB: se carga solo al abrir la página de un negocio
const BranchMap = lazy(() => import('./BranchMap'));

/** Desplaza suavemente hasta un bloque, dejando aire para la cabecera fija. */
const scrollToEl = (el: HTMLElement | null) => {
  if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - 80;
  window.scrollTo({ top, behavior: 'smooth' });
};

export interface StepItem {
  key: string;
  label: string;
  value?: string | null;
  done: boolean;
  /** Se puede tocar para volver a este paso */
  onClick?: () => void;
}

/** Barra horizontal de pasos, fija bajo la cabecera. */
function Stepper({ steps, top, onBack, backLabel }: { steps: StepItem[]; top: number; onBack: () => void; backLabel: string }) {
  const currentIndex = Math.max(steps.findIndex((st) => !st.done), 0);
  const listRef = useRef<HTMLOListElement>(null);

  // En móviles la barra se desplaza sola para mostrar el paso actual
  useEffect(() => {
    const el = listRef.current?.querySelector('[aria-current="step"]') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [currentIndex]);

  return (
    <nav
      aria-label="Pasos de la reserva"
      className="sticky z-30 -mx-4 sm:mx-0 px-4 sm:px-0 py-2 bg-[#f8fafc]/90 backdrop-blur-md"
      style={{ top }}
    >
      <div className="flex items-stretch gap-1.5 bg-[#1c2128] border border-[#2d333b] rounded-2xl p-1.5 shadow-lg">
      <button
        type="button"
        onClick={onBack}
        aria-label={backLabel}
        title={backLabel}
        className="shrink-0 flex items-center gap-1.5 rounded-xl px-2.5 sm:px-3 bg-[#0f1115] border border-[#2d333b] hover:border-[#c5a059] text-[#e2e8f0]/80 hover:text-[#c5a059] text-[10px] font-bold uppercase tracking-wider transition-colors"
        id="detail-back-btn"
      >
        <ArrowLeft className="w-4 h-4 text-[#c5a059]" />
        <span className="hidden sm:inline">Atrás</span>
      </button>
      <ol ref={listRef} className="flex flex-1 min-w-0 items-stretch gap-1 overflow-x-auto [scrollbar-width:none]">
        {steps.map((st, i) => {
          const current = i === currentIndex && !st.done;
          const clickable = Boolean(st.onClick) && (st.done || current);
          return (
            <li key={st.key} className="flex items-center flex-1 min-w-[116px] md:min-w-0">
              <button
                type="button"
                disabled={!clickable}
                onClick={st.onClick}
                aria-current={current ? 'step' : undefined}
                className={`w-full flex items-center gap-2 rounded-xl px-2 py-1.5 text-left transition-colors ${
                  current ? 'bg-[#c5a059]/15' : clickable ? 'hover:bg-white/5' : ''
                } disabled:cursor-default`}
                title={st.done && st.onClick ? `Cambiar ${st.label.toLowerCase()}` : undefined}
              >
                <span
                  className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-bold border ${
                    st.done
                      ? 'bg-[#c5a059] border-[#c5a059] text-[#0f1115]'
                      : current
                        ? 'border-[#c5a059] text-[#c5a059]'
                        : 'border-[#2d333b] text-[#e2e8f0]/35'
                  }`}
                  aria-hidden="true"
                >
                  {st.done ? <Check className="w-3.5 h-3.5" /> : i + 1}
                </span>
                <span className="min-w-0">
                  <span className={`block truncate text-[10px] font-bold uppercase tracking-wider ${st.done || current ? 'text-[#e2e8f0]/80' : 'text-[#e2e8f0]/35'}`}>
                    {st.label}
                  </span>
                  <span className={`block text-[11px] truncate max-w-[110px] first-letter:uppercase ${st.value ? 'text-[#c5a059]' : 'text-[#e2e8f0]/25'}`}>
                    {st.value || (current ? 'Elige…' : '—')}
                  </span>
                </span>
              </button>
              {i < steps.length - 1 && <span className={`hidden md:block w-3 h-px shrink-0 ${st.done ? 'bg-[#c5a059]/60' : 'bg-[#2d333b]'}`} aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
      </div>
    </nav>
  );
}

interface BusinessDetailProps {
  slug: string;
  /** Sucursal indicada en la URL (/negocio/sucursal) */
  branchSlug?: string;
  onBranchChange?: (branchSlug: string) => void;
  currentUser: Profile | null;
  onBack: () => void;
  onRequireAuth: () => void;
  onSuccessBooking: () => void;
}

const getWhatsAppUrl = (phone: string) => {
  const clean = phone.replace(/[^\d]/g, '');
  let finalPhone = clean;
  if (clean.startsWith('0')) {
    finalPhone = '593' + clean.slice(1);
  } else if (clean.length === 9 && !clean.startsWith('593') && !clean.startsWith('34')) {
    finalPhone = '593' + clean;
  }
  const text = encodeURIComponent('vengo de ReservasEC quisiera mas informacion sobre su negocio');
  return `https://wa.me/${finalPhone}?text=${text}`;
};

export default function BusinessDetail({
  slug,
  branchSlug,
  onBranchChange,
  currentUser,
  onBack,
  onRequireAuth,
  onSuccessBooking
}: BusinessDetailProps) {
  const [business, setBusiness] = useState<Business | null>(null);
  const [allServices, setAllServices] = useState<Service[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchServices, setBranchServices] = useState<BranchService[]>([]);
  const [schedules, setSchedules] = useState<ProfessionalSchedule[]>([]);
  const [selectedBranchId, setSelectedBranchId] = useState<string>('');

  const selectedBranch = branches.find((b) => b.id === selectedBranchId) || null;
  const multiBranch = branches.length > 1;

  const [professionals, setProfessionals] = useState<Professional[]>([]);

  // Catálogo de la sucursal elegida: solo servicios activos allí, con su precio propio
  // y que algún profesional atienda en esa sucursal (si no, no se podría reservar)
  const services: Service[] = React.useMemo(() => {
    if (!selectedBranch) return allServices;
    const bookable = (srvId: string) =>
      professionals.some(
        (p) =>
          p.is_active !== false &&
          p.service_ids?.includes(srvId) &&
          schedules.some((sch) => sch.professional_id === p.id && sch.branch_id === selectedBranch.id)
      );
    return allServices
      .map((srv) => {
        const row = branchServices.find((bs) => bs.branch_id === selectedBranch.id && bs.service_id === srv.id);
        if (row && !row.is_active) return null;
        if (!bookable(srv.id)) return null;
        return row && row.price_override !== null ? { ...srv, price: row.price_override } : srv;
      })
      .filter(Boolean) as Service[];
  }, [allServices, branchServices, selectedBranch, professionals, schedules]);

  const contactAddress = selectedBranch?.address || business?.address || '';
  const contactPhone = selectedBranch?.phone || business?.phone || '';
  const contactMaps = selectedBranch?.google_maps_url || business?.google_maps_url;

  // SEO al navegar dentro de la SPA (la primera carga ya trae la meta desde el servidor)
  useSeo({
    title: business
      ? `${business.name}${multiBranch && selectedBranch ? ` – ${selectedBranch.name}` : ''} · Reserva tu cita online | ReservasEC`
      : 'ReservasEC',
    description: business
      ? `${(business.description || business.category).slice(0, 120)} Reserva online en ${contactAddress}.`.slice(0, 160)
      : undefined,
    path: multiBranch && selectedBranch ? `/${slug}/${selectedBranch.slug}` : `/${slug}`,
    image: business?.cover_url,
    skip: !business,
  });
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [showCertModal, setShowCertModal] = useState<boolean>(false);
  const [showGalleryModal, setShowGalleryModal] = useState<boolean>(false);
  const [galleryModalIndex, setGalleryModalIndex] = useState<number>(0);
  const [galleryViewMode, setGalleryViewMode] = useState<'carousel' | 'grid'>('carousel');
  const [loading, setLoading] = useState<boolean>(true);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState<number>(0);
  const [activeServiceImages, setActiveServiceImages] = useState<Record<string, string>>({});
  const [userLocation, setUserLocation] = useState<LatLng | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState('');
  const branchStepRef = useRef<HTMLDivElement>(null);
  const stepsTopRef = useRef<HTMLDivElement>(null);
  const [activeStep, setActiveStep] = useState<'branch' | 'service' | 'agenda'>('service');
  const [progress, setProgress] = useState<BookingProgress | null>(null);
  const [jumpTo, setJumpTo] = useState<{ step: BookingJumpStep; nonce: number } | null>(null);
  const [showLocation, setShowLocation] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(64);

  useEffect(() => {
    const header = document.getElementById('main-header');
    if (!header) return;
    const update = () => setHeaderHeight(header.offsetHeight);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(header);
    return () => ro.disconnect();
  }, []);

  /** Al cambiar de paso, si el inicio quedó fuera de la vista, subir hasta la barra de pasos. */
  const focusSteps = () =>
    requestAnimationFrame(() =>
      setTimeout(() => {
        const el = stepsTopRef.current;
        if (!el) return;
        const top = el.getBoundingClientRect().top;
        if (top < headerHeight) window.scrollTo({ top: top + window.scrollY - headerHeight, behavior: 'smooth' });
      }, 40)
    );
  const serviceStepRef = useRef<HTMLDivElement>(null);
  const bookingStepRef = useRef<HTMLDivElement>(null);

  // Puntos del mapa (memo: el mapa no se redibuja en cada render)
  const mapPoints: MapPoint[] = React.useMemo(
    () =>
      branches
        .map((b) => {
          const p = branchPoint(b);
          return p ? { ...p, id: b.id, label: b.name, sublabel: b.address } : null;
        })
        .filter(Boolean) as MapPoint[],
    [branches]
  );

  // Distancia de cada sucursal al usuario (si compartió su ubicación)
  const distances: Record<string, number> = React.useMemo(() => {
    if (!userLocation) return {};
    return Object.fromEntries(mapPoints.map((p) => [p.id, distanceKm(userLocation, p)]));
  }, [userLocation, mapPoints]);
  const nearestId = React.useMemo(() => {
    const entries = Object.entries(distances);
    return entries.length ? entries.sort((a, b) => a[1] - b[1])[0][0] : null;
  }, [distances]);
  const sortedBranches = React.useMemo(
    () => (userLocation ? [...branches].sort((a, b) => (distances[a.id] ?? 1e9) - (distances[b.id] ?? 1e9)) : branches),
    [branches, distances, userLocation]
  );

  const locateUser = () => {
    if (!('geolocation' in navigator)) {
      setLocationError('Tu navegador no permite obtener la ubicación.');
      return;
    }
    setLocating(true);
    setLocationError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        setLocationError(
          err.code === err.PERMISSION_DENIED
            ? 'No diste permiso de ubicación. Puedes activarlo en el candado de la barra de direcciones.'
            : 'No pudimos obtener tu ubicación. Inténtalo de nuevo.'
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const chooseBranch = (br: Branch) => {
    if (br.id === selectedBranchId) return;
    setSelectedBranchId(br.id);
    setSelectedService(null);
    onBranchChange?.(br.slug);
  };

  const chooseService = (srv: Service) => {
    setSelectedService(srv);
    setProgress(null);
    setActiveStep('agenda');
    focusSteps();
  };

  const goToStep = (step: 'branch' | 'service') => {
    setActiveStep(step);
    setProgress(null);
    focusSteps();
  };

  const jump = (step: BookingJumpStep) => {
    setActiveStep('agenda');
    setJumpTo({ step, nonce: Date.now() });
    focusSteps();
  };

  // Avance del cliente dentro de la agenda: subir a la barra si el siguiente paso quedó arriba
  useEffect(() => {
    if (activeStep === 'agenda') focusSteps();
  }, [progress?.reviewing]);

  const shortDate = (ymd?: string | null) => {
    if (!ymd) return null;
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-EC', { weekday: 'short', day: 'numeric', month: 'short' });
  };

  const inAgenda = activeStep === 'agenda' && Boolean(selectedService);
  const firstStep = multiBranch ? 'branch' : 'service';
  // La cabecera completa (galería + info) solo en el primer paso; luego se reduce
  const showFullHero = activeStep === firstStep && !inAgenda;

  /** Botón fijo "Atrás": retrocede un paso; en el primero vuelve al catálogo. */
  const goBack = () => {
    if (inAgenda) {
      if (progress?.reviewing) return jump('schedule');
      return goToStep('service');
    }
    if (activeStep === 'service' && multiBranch) return goToStep('branch');
    onBack();
  };
  const steps: StepItem[] = [
    ...(multiBranch
      ? [{ key: 'branch', label: 'Sucursal', value: selectedBranch?.name, done: activeStep !== 'branch', onClick: () => goToStep('branch') }]
      : []),
    { key: 'service', label: 'Servicio', value: selectedService?.name, done: inAgenda, onClick: () => goToStep('service') },
    {
      key: 'schedule',
      label: 'Cita',
      value: inAgenda && progress?.time ? `${shortDate(progress.date)} · ${progress.time}` : null,
      done: inAgenda && Boolean(progress?.reviewing || progress?.done),
      onClick: inAgenda && !progress?.done ? () => jump('schedule') : undefined,
    },
    { key: 'confirm', label: 'Confirmar', value: progress?.done ? 'Listo' : progress?.reviewing ? 'Revisa y confirma' : null, done: Boolean(progress?.done) },
  ];

  useEffect(() => {
    const loadBusinessDetail = async () => {
      try {
        setLoading(true);
        const data = await db.getBusinessBySlug(slug);
        if (data) {
          setBusiness(data);
          const [srvs, profs, brs] = await Promise.all([
            db.getServices(data.id),
            db.getProfessionals(data.id),
            db.getBranches(data.id),
          ]);
          const activeBranches = brs.filter((b) => b.is_active);
          setAllServices(srvs);
          setProfessionals(profs);
          setBranches(activeBranches);
          const [bs, sch] = await Promise.all([
            db.getBranchServices(activeBranches.map((b) => b.id)),
            db.getSchedules(profs.map((p) => p.id)),
          ]);
          setBranchServices(bs);
          setSchedules(sch);
          const fromUrl = activeBranches.find((b) => b.slug === branchSlug);
          setSelectedBranchId((fromUrl || activeBranches.find((b) => b.is_main) || activeBranches[0])?.id || '');
          // Con varias sucursales se empieza eligiendo la sucursal (salvo que venga en la URL)
          setActiveStep(activeBranches.length > 1 && !fromUrl ? 'branch' : 'service');
        }
      } catch (err) {
        console.error('Error al cargar detalles de empresa:', err);
      } finally {
        setLoading(false);
      }
    };
    loadBusinessDetail();
  }, [slug]);

  const allPhotos = [
    business?.cover_url,
    ...(business?.gallery_urls || [])
  ].filter(Boolean) as string[];

  useEffect(() => {
    if (!showGalleryModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowGalleryModal(false);
      } else if (e.key === 'ArrowLeft') {
        setGalleryModalIndex((prev) => (allPhotos.length > 0 ? (prev === 0 ? allPhotos.length - 1 : prev - 1) : 0));
      } else if (e.key === 'ArrowRight') {
        setGalleryModalIndex((prev) => (allPhotos.length > 0 ? (prev === allPhotos.length - 1 ? 0 : prev + 1) : 0));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGalleryModal, allPhotos.length]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 text-center">
        <span className="font-mono text-sm text-[#c5a059] animate-pulse">Cargando detalles de la empresa...</span>
      </div>
    );
  }

  if (!business) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-20 text-center space-y-4">
        <h2 className="font-display italic font-bold text-2xl text-[#c5a059]">Empresa no encontrada</h2>
        <button onClick={onBack} className="bg-[#c5a059] text-[#0f1115] font-bold uppercase tracking-wider text-xs px-5 py-2.5 rounded-lg">
          Volver al Catálogo
        </button>
      </div>
    );
  }

  const chipClass =
    'inline-flex items-center gap-2 px-3.5 py-1.5 bg-[#16191f] hover:bg-[#2d333b] border border-[#2d333b] hover:border-[#c5a059]/40 text-[#e2e8f0] hover:text-[#c5a059] font-medium text-xs rounded-xl transition-all';
  const contactChips = (
    <div className="flex flex-wrap gap-2">
      <a
        href={contactMaps || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(contactAddress)}`}
        target="_blank"
        rel="noopener noreferrer"
        className={chipClass}
        title="Ver ubicación en Google Maps"
      >
        <MapPin className="w-3.5 h-3.5 text-[#c5a059] shrink-0" />
        <span>{multiBranch && selectedBranch ? `${selectedBranch.name}: ` : ''}{contactAddress}</span>
      </a>
      {!multiBranch && mapPoints.length > 0 && (
        <button type="button" onClick={() => setShowLocation((v) => !v)} aria-expanded={showLocation} className={chipClass}>
          <Navigation className="w-3.5 h-3.5 text-[#c5a059]" />
          {showLocation ? 'Ocultar mapa' : 'Ver en el mapa'}
        </button>
      )}
      {contactPhone && (
        <a href={getWhatsAppUrl(contactPhone)} target="_blank" rel="noopener noreferrer" className={chipClass} title="Contactar por WhatsApp">
          <Phone className="w-3.5 h-3.5 text-[#c5a059]" />
          <span>WhatsApp {contactPhone}</span>
        </a>
      )}
    </div>
  );
  const certButton = (
    <button
      type="button"
      onClick={() => setShowCertModal(true)}
      className="bg-[#c5a059]/10 text-[#c5a059] hover:bg-[#c5a059] hover:text-[#0f1115] border border-[#c5a059]/30 font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5 transition-all w-fit"
      id="view-diplomas-btn"
    >
      <Award className="w-4 h-4" />
      <span>Certificados y diplomas</span>
    </button>
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5 animate-in fade-in duration-200" id="business-detail">

      {/* ------------------------------------------------ CABECERA: galería arriba + información debajo */}
      {showFullHero ? (
        <section className="bg-[#1c2128] border border-[#2d333b] rounded-2xl overflow-hidden shadow-xl" aria-label={business.name}>
          {allPhotos.length > 0 && (() => {
            const safeIndex = currentPhotoIndex % allPhotos.length;
            const openGallery = (mode: 'carousel' | 'grid' = 'carousel') => {
              setGalleryViewMode(mode);
              setGalleryModalIndex(safeIndex);
              setShowGalleryModal(true);
            };
            const step = (d: number) => setCurrentPhotoIndex((p) => (p + d + allPhotos.length) % allPhotos.length);
            return (
              <div
                className="relative aspect-[16/9] sm:aspect-[21/8] lg:aspect-auto lg:h-[340px] w-full bg-[#0f1115] group cursor-pointer"
                onClick={() => openGallery()}
                id="top-gallery-carousel"
              >
                <img src={allPhotos[safeIndex]} alt={`${business.name}, foto ${safeIndex + 1} de ${allPhotos.length}`} className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#1c2128] via-transparent to-black/30 pointer-events-none" />
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); openGallery('grid'); }}
                  className="absolute top-3 right-3 flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/65 hover:bg-[#c5a059] text-white hover:text-[#0f1115] backdrop-blur-md border border-white/10 text-xs font-bold transition-all"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Galería · {allPhotos.length} {allPhotos.length === 1 ? 'foto' : 'fotos'}
                </button>
                {allPhotos.length > 1 && (
                  <>
                    <button type="button" onClick={(e) => { e.stopPropagation(); step(-1); }} aria-label="Foto anterior" className="absolute left-3 top-1/2 -translate-y-1/2 bg-[#0f1115]/80 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] p-2 rounded-full border border-[#2d333b] transition-all">
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button type="button" onClick={(e) => { e.stopPropagation(); step(1); }} aria-label="Foto siguiente" className="absolute right-3 top-1/2 -translate-y-1/2 bg-[#0f1115]/80 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] p-2 rounded-full border border-[#2d333b] transition-all">
                      <ChevronRight className="w-5 h-5" />
                    </button>
                    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                      {allPhotos.map((_, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => setCurrentPhotoIndex(i)}
                          aria-label={`Ir a foto ${i + 1}`}
                          className={`h-1.5 rounded-full transition-all ${i === safeIndex ? 'bg-[#c5a059] w-4' : 'bg-white/50 w-1.5'}`}
                        />
                      ))}
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          <div className="p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              {/* En el teléfono el logo se omite: a ese tamaño se ve mal */}
              {business.logo_url ? (
                <img src={business.logo_url} alt="" className="hidden sm:block w-16 h-16 rounded-xl object-cover border-2 border-[#2d333b] bg-[#16191f] shrink-0" referrerPolicy="no-referrer" />
              ) : (
                <div className="hidden sm:flex w-16 h-16 rounded-xl border-2 border-[#2d333b] bg-[#16191f] shrink-0 items-center justify-center text-2xl font-bold uppercase text-[#c5a059]">
                  {business.name.charAt(0)}
                </div>
              )}
              <div className="min-w-0 space-y-1.5">
                <span className="inline-block bg-[#c5a059] text-[#0f1115] text-[9px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">{business.category}</span>
                <h1 className="font-display italic font-bold text-2xl sm:text-3xl leading-tight text-[#c5a059]">{business.name}</h1>
                <div className={`${showInfo ? 'block' : 'hidden sm:block'} space-y-2.5`}>
                  <p className="text-xs text-[#e2e8f0]/60 max-w-2xl">{business.description}</p>
                  {contactChips}
                </div>
              </div>
            </div>
            <div className={`${showInfo ? 'flex' : 'hidden sm:flex'} shrink-0`}>{certButton}</div>
            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              aria-expanded={showInfo}
              className="sm:hidden self-start inline-flex items-center gap-1.5 text-xs font-semibold text-[#c5a059]"
            >
              <Info className="w-3.5 h-3.5" />
              {showInfo ? 'Ocultar información' : 'Ver información del local'}
            </button>
          </div>
        </section>
      ) : (
        /* Al avanzar en la reserva, la cabecera se reduce a una línea */
        <section className="bg-[#1c2128] border border-[#2d333b] rounded-2xl px-4 py-3 shadow-lg" aria-label={business.name}>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <span className="block text-[9px] font-bold uppercase tracking-wider text-[#e2e8f0]/40 truncate">{business.category}</span>
              <h1 className="font-display italic font-bold text-lg leading-tight text-[#c5a059] truncate">{business.name}</h1>
            </div>
            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              aria-expanded={showInfo}
              className="shrink-0 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider bg-white/5 border border-[#2d333b] hover:border-[#c5a059]/50 text-[#e2e8f0] px-3 py-2 rounded-lg"
            >
              <Info className="w-3.5 h-3.5 text-[#c5a059]" /> {showInfo ? 'Ocultar' : 'Info'}
            </button>
          </div>
          {showInfo && (
            <div className="mt-3 pt-3 border-t border-[#2d333b] space-y-3 animate-in fade-in duration-200">
              <p className="text-xs text-[#e2e8f0]/60">{business.description}</p>
              {contactChips}
              {certButton}
            </div>
          )}
        </section>
      )}

      {/* ------------------------------------------------ PASO: SUCURSAL / UBICACIÓN */}
      {/* Barra de pasos (fija bajo la cabecera) */}
      <div ref={stepsTopRef} className="!mt-4" />
      <Stepper steps={steps} top={headerHeight} onBack={goBack} backLabel={showFullHero ? 'Volver al catálogo' : 'Paso anterior'} />

      {((multiBranch && activeStep === 'branch') || (!multiBranch && showLocation && mapPoints.length > 0)) && (
        <section ref={branchStepRef} className="bg-[#1c2128] border border-[#2d333b] rounded-2xl p-5 sm:p-6 space-y-4 animate-in fade-in duration-200" id="branch-selector" aria-label="Sucursal">
          <h3 className="font-display italic font-bold text-lg text-[#c5a059]">{multiBranch ? 'Elige la sucursal' : 'Ubicación'}</h3>

          {(
            <div className={`grid gap-4 ${multiBranch ? 'lg:grid-cols-5' : ''}`}>
              {multiBranch && (
                <div className="lg:col-span-2 space-y-2 lg:max-h-[340px] lg:overflow-y-auto lg:pr-1" role="radiogroup" aria-label="Sucursales">
                  {sortedBranches.map((br) => {
                    const active = br.id === selectedBranchId;
                    const km = distances[br.id];
                    return (
                      <button
                        key={br.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => chooseBranch(br)}
                        className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer ${
                          active ? 'bg-[#c5a059]/10 border-[#c5a059] ring-2 ring-[#c5a059]/20' : 'bg-[#0f1115] border-[#2d333b] hover:border-[#c5a059]/40'
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className={`font-bold text-sm ${active ? 'text-[#c5a059]' : 'text-[#e2e8f0]'}`}>{br.name}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            {br.id === nearestId && (
                              <span className="text-[9px] font-bold uppercase tracking-wide bg-sky-400/15 text-sky-300 border border-sky-400/30 px-2 py-0.5 rounded-full">Más cercana</span>
                            )}
                            {km !== undefined && <span className="text-[10px] font-mono text-[#e2e8f0]/60">{formatDistance(km)}</span>}
                            {active && <Check className="w-4 h-4 text-[#c5a059]" />}
                          </span>
                        </span>
                        <span className="mt-1 flex items-start gap-1.5 text-xs text-[#e2e8f0]/60">
                          <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#c5a059]/70" />
                          {br.address}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className={`space-y-2 ${multiBranch ? 'lg:col-span-3' : ''}`}>
                {mapPoints.length > 0 ? (
                  <Suspense fallback={<div className="h-64 sm:h-[300px] rounded-xl border border-[#2d333b] bg-[#0f1115] animate-pulse" />}>
                    <BranchMap
                      points={mapPoints}
                      selectedId={selectedBranchId}
                      onSelect={(id) => { const br = branches.find((b) => b.id === id); if (br) chooseBranch(br); }}
                      userLocation={userLocation}
                      className="h-64 sm:h-[300px]"
                    />
                  </Suspense>
                ) : (
                  <div className="h-40 rounded-xl border border-dashed border-[#2d333b] bg-[#0f1115] flex items-center justify-center text-center text-xs text-[#e2e8f0]/50 p-4">
                    Este negocio aún no ubicó sus sucursales en el mapa.
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  {mapPoints.length > 0 && (
                    <button
                      type="button"
                      onClick={locateUser}
                      disabled={locating}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold bg-[#0f1115] border border-[#2d333b] hover:border-sky-400/50 text-[#e2e8f0] px-3 py-2 rounded-lg transition-colors disabled:opacity-60"
                    >
                      {locating ? <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-300" /> : <LocateFixed className="w-3.5 h-3.5 text-sky-300" />}
                      {userLocation ? 'Actualizar mi ubicación' : multiBranch ? 'Ver cuál me queda más cerca' : 'Ver qué tan lejos estoy'}
                    </button>
                  )}
                  {multiBranch && nearestId && nearestId !== selectedBranchId && (
                    <button
                      type="button"
                      onClick={() => { const br = branches.find((b) => b.id === nearestId); if (br) chooseBranch(br); }}
                      className="inline-flex items-center gap-1.5 text-xs font-bold bg-sky-400/15 border border-sky-400/40 text-sky-200 px-3 py-2 rounded-lg"
                    >
                      Elegir la más cercana
                    </button>
                  )}
                  {selectedBranch && (
                    <a
                      href={directionsUrl(branchPoint(selectedBranch), selectedBranch.address)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#c5a059] hover:underline px-1 py-2"
                    >
                      <Navigation className="w-3.5 h-3.5" /> Cómo llegar{multiBranch ? ` a ${selectedBranch.name}` : ''}
                    </a>
                  )}
                </div>
                {!multiBranch && selectedBranch && distances[selectedBranch.id] !== undefined && (
                  <p className="text-xs text-[#e2e8f0]/70">Estás a <strong className="text-[#e2e8f0]">{formatDistance(distances[selectedBranch.id])}</strong> del local.</p>
                )}
                {locationError && <p className="text-xs text-amber-300" role="status">{locationError}</p>}
                {mapPoints.length > 0 && !userLocation && !locationError && (
                  <p className="text-[10px] text-[#e2e8f0]/40">Tu ubicación solo se usa en este dispositivo para calcular distancias; no se guarda.</p>
                )}
              </div>
            </div>
          )}

          {multiBranch && (
            <button
              type="button"
              onClick={() => goToStep('service')}
              className="w-full sm:w-auto bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-lg"
            >
              Continuar con {selectedBranch?.name}
            </button>
          )}
        </section>
      )}

      {/* ------------------------------------------------ PASO: SERVICIO */}
      {activeStep === 'service' && (
      <section ref={serviceStepRef} className="bg-[#1c2128] border border-[#2d333b] rounded-2xl p-5 sm:p-6 space-y-4 animate-in fade-in duration-200" aria-label="Servicio">
        <h3 className="font-display italic font-bold text-lg text-[#c5a059]">
          Elige un servicio{multiBranch && selectedBranch ? <span className="not-italic font-sans font-normal text-xs text-[#e2e8f0]/50"> · {selectedBranch.name}</span> : null}
        </h3>

        {(
          services.length === 0 ? (
            <div className="text-center py-12 text-[#e2e8f0]/40 bg-[#1c2128] border border-dashed border-[#2d333b] rounded-2xl">
              <Briefcase className="w-10 h-10 mx-auto mb-2 text-[#2d333b]" />
              <span className="text-xs font-semibold">
                {multiBranch ? 'Esta sucursal aún no tiene servicios publicados. Prueba con otra sucursal.' : 'Este negocio aún no tiene servicios publicados.'}
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" id="detail-services-list">
              {services.map((srv) => {
                const isSelected = selectedService?.id === srv.id;
                return (
                  <div
                    key={srv.id}
                    onClick={() => chooseService(srv)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseService(srv); } }}
                    aria-label={`Elegir ${srv.name}, ${money(srv.price)}, ${srv.duration_minutes} minutos`}
                    className={`bg-[#1c2128] border rounded-2xl overflow-hidden shadow-lg hover:shadow-2xl hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#c5a059] cursor-pointer transition-all duration-200 flex flex-col justify-between ${
                      isSelected
                        ? 'border-[#c5a059] ring-2 ring-[#c5a059]/20 bg-[#16191f]'
                        : 'border-[#2d333b]'
                    }`}
                  >
                    <div>
                       {/* Imagen del Servicio */}
                      <div className="h-40 w-full relative bg-[#0f1115] group/img flex items-center justify-center">
                        {(activeServiceImages[srv.id] || srv.image_url) ? (
                          <img
                            src={activeServiceImages[srv.id] || srv.image_url}
                            alt={srv.name}
                            className="w-full h-full object-cover opacity-80"
                          />
                        ) : (
                          <div className="w-full h-full bg-gradient-to-br from-[#16191f] to-[#0f1115] flex flex-col items-center justify-center text-[#e2e8f0]/30 p-4">
                            <ImageIcon className="w-8 h-8 text-[#c5a059]/40 mb-1" />
                            <span className="text-[10px] font-bold uppercase tracking-wider text-[#c5a059]/60">Sin foto de servicio</span>
                          </div>
                        )}
                        {isSelected && (
                          <div className="absolute top-2 right-2 bg-[#c5a059] text-[#0f1115] text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-0.5 uppercase tracking-wide shadow-md">
                            <Check className="w-2.5 h-2.5" /> Seleccionado
                          </div>
                        )}

                        {/* Thumbnails if multiple images exist */}
                        {srv.image_urls && srv.image_urls.length > 0 && (
                          <div className="absolute bottom-2 left-2 right-2 flex gap-1 justify-center opacity-0 group-hover/img:opacity-100 transition-opacity duration-200 bg-black/50 backdrop-blur-xs p-1 rounded-lg">
                            {[srv.image_url || "", ...srv.image_urls].filter(Boolean).map((url, idx) => {
                              const isCurrent = (activeServiceImages[srv.id] || srv.image_url || "") === url;
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setActiveServiceImages(prev => ({ ...prev, [srv.id]: url }));
                                  }}
                                  className={`w-5 h-5 rounded-md border overflow-hidden shrink-0 transition-all ${
                                    isCurrent
                                      ? 'border-[#c5a059] scale-110'
                                      : 'border-slate-600 hover:border-slate-400'
                                  }`}
                                >
                                  <img src={url} alt={`${srv.name} – foto`} loading="lazy" className="w-full h-full object-cover" />
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Detalles del Servicio */}
                      <div className="p-4 space-y-2">
                        <h4 className="font-display italic font-bold text-base text-[#e2e8f0] group-hover:text-[#c5a059] transition-colors leading-snug">
                          {srv.name}
                        </h4>
                        <p className="text-xs text-[#e2e8f0]/60 line-clamp-2 leading-relaxed min-h-[32px]">{srv.description}</p>
                      </div>
                    </div>

                    {/* Pie de la Tarjeta con Precio y Duración */}
                    <div className="p-4 border-t border-[#2d333b] bg-[#0f1115]/30 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className="flex items-center gap-1 text-[10px] text-[#e2e8f0]/50 font-mono">
                          <Clock className="w-3.5 h-3.5 text-[#c5a059]/70" />
                          <span>{srv.duration_minutes} min</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono font-bold text-sm text-[#c5a059]">
                          {money(srv.price)}
                        </span>
                        <button
                          type="button"
                          className={`text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-lg border transition-all cursor-pointer ${
                            isSelected
                              ? 'bg-[#c5a059] border-[#c5a059] text-[#0f1115]'
                              : 'bg-[#0f1115] border-[#2d333b] text-[#e2e8f0] hover:bg-white/5'
                          }`}
                        >
                          {isSelected ? 'Elegido' : 'Elegir'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}
      </section>
      )}

      {/* ------------------------------------------------ PASO: AGENDA */}
      {inAgenda && selectedService && (
        <section ref={bookingStepRef} className="space-y-3 animate-in fade-in duration-300" id="booking-wizard-step" aria-label="Agenda">
          <BookingCalendar
            onProgress={setProgress}
            jumpTo={jumpTo}
            business={business}
            branch={selectedBranch}
            schedules={schedules}
            service={selectedService}
            currentUser={currentUser}
            onRequireAuth={onRequireAuth}
            onSuccess={onSuccessBooking}
          />
        </section>
      )}

      {/* Reseñas: se ocultan mientras se reserva para no alargar la página */}
      {!inAgenda && (
        <div className="border-t border-[#2d333b] pt-8">
          <ReviewList businessId={business.id} />
        </div>
      )}

      {/* VENTANA EMERGENTE DE CERTIFICADOS PROFESIONALES (MODAL) */}
      {showCertModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#16191f] rounded-2xl shadow-2xl border border-[#2d333b] max-w-lg w-full overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Cabecera Modal */}
            <div className="bg-[#0f1115] border-b border-[#2d333b] p-6 flex justify-between items-start">
              <div>
                <h3 className="font-display italic font-bold text-lg leading-tight text-[#c5a059]">Certificaciones Profesionales</h3>
                <p className="text-[#e2e8f0]/60 text-xs mt-0.5">{business.name}</p>
              </div>
              <button
                onClick={() => setShowCertModal(false)}
                className="text-[#e2e8f0]/60 hover:text-[#e2e8f0] text-xs font-semibold border border-[#2d333b] px-2.5 py-1 rounded-md bg-white/5 transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>

            {/* Contenido Modal */}
            <div className="p-6 space-y-4 max-h-[60vh] overflow-y-auto">
              {(!business.certificates || business.certificates.length === 0) ? (
                <div className="text-center py-8 text-[#e2e8f0]/40">
                  <Award className="w-12 h-12 text-[#2d333b] mx-auto mb-2" />
                  <span className="text-xs font-semibold">Este negocio aún no cuenta con certificados registrados por el administrador.</span>
                </div>
              ) : (
                <div className="space-y-4" id="modal-certificates-list">
                  {business.certificates.map((cert: any, idx: number) => (
                    <div key={idx} className="flex gap-4 p-4 border border-[#2d333b] rounded-xl bg-[#0f1115]">
                      <div className="bg-[#c5a059]/10 text-[#c5a059] w-12 h-12 rounded-lg flex items-center justify-center shrink-0 border border-[#c5a059]/30">
                        <Award className="w-6 h-6" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h4 className="font-display italic font-bold text-sm text-[#e2e8f0] leading-tight">
                          {cert.title}
                        </h4>
                        <span className="block text-xs text-[#e2e8f0]/70 mt-1 font-medium">{cert.institution}</span>
                        <div className="flex flex-wrap items-center gap-1.5 mt-2">
                          <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-0.5">
                            <Check className="w-3 h-3" /> Verificado por ReservasEC
                          </span>
                          <span className="text-[10px] text-[#e2e8f0]/40 font-mono font-medium">Año: {cert.year}</span>
                        </div>
                        {cert.file_url && (
                          <div className="mt-3 pt-2.5 border-t border-[#2d333b]/40">
                            <a
                              href={cert.file_url}
                              download={cert.file_name || 'certificado'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 text-xs text-[#c5a059] hover:text-[#b08d4a] transition-colors font-medium bg-[#1c2128] border border-[#2d333b] px-3 py-1.5 rounded-lg"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span className="max-w-[200px] truncate">Descargar {cert.file_name || 'Archivo'}</span>
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Pie Modal */}
            <div className="bg-[#0f1115] px-6 py-4 border-t border-[#2d333b] flex justify-end">
              <button
                onClick={() => setShowCertModal(false)}
                className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-lg transition-colors cursor-pointer"
                id="modal-close-certs-btn"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VENTANA EMERGENTE: CATÁLOGO COMPLETO DE FOTOS DE LA EMPRESA */}
      {showGalleryModal && allPhotos.length > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col justify-between p-3 sm:p-6 animate-in fade-in duration-200"
          onClick={() => setShowGalleryModal(false)}
        >
          {/* Barra Superior del Catálogo */}
          <div
            className="w-full max-w-6xl mx-auto flex items-center justify-between gap-4 pb-3 border-b border-[#2d333b]/80 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#c5a059]/15 border border-[#c5a059]/30 flex items-center justify-center text-[#c5a059] shrink-0">
                <ImageIcon className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold text-[#c5a059] uppercase tracking-wider">Catálogo del Establecimiento</span>
                  <span className="text-[10px] font-mono bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0]/80 px-2 py-0.5 rounded-md">
                    {galleryViewMode === 'carousel' ? `${galleryModalIndex + 1} de ${allPhotos.length}` : `${allPhotos.length} fotos totales`}
                  </span>
                </div>
                <h3 className="font-display italic font-bold text-base sm:text-lg text-[#e2e8f0] leading-tight">
                  {business.name}
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-2 sm:gap-3">
              {/* Botón cambiar de vista */}
              <div className="bg-[#1c2128] p-0.5 rounded-xl border border-[#2d333b] flex items-center">
                <button
                  type="button"
                  onClick={() => setGalleryViewMode('carousel')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    galleryViewMode === 'carousel'
                      ? 'bg-[#c5a059] text-[#0f1115] shadow-sm'
                      : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                  }`}
                  title="Vista de una foto ampliada"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Detalle</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGalleryViewMode('grid')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    galleryViewMode === 'grid'
                      ? 'bg-[#c5a059] text-[#0f1115] shadow-sm'
                      : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                  }`}
                  title="Vista en mosaico / cuadrícula"
                >
                  <Grid className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Mosaico</span>
                </button>
              </div>

              {/* Botón Cerrar */}
              <button
                type="button"
                onClick={() => setShowGalleryModal(false)}
                className="text-[#e2e8f0]/80 hover:text-white bg-[#1c2128] hover:bg-rose-500/20 hover:border-rose-500/40 border border-[#2d333b] p-2 sm:px-3 sm:py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer text-xs font-bold"
                aria-label="Cerrar catálogo"
                title="Cerrar (Esc)"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">Cerrar</span>
              </button>
            </div>
          </div>

          {/* Cuerpo Central del Catálogo */}
          <div
            className="w-full max-w-6xl mx-auto flex-1 flex items-center justify-center my-3 relative overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {galleryViewMode === 'carousel' ? (
              <div className="relative w-full h-full flex flex-col items-center justify-center">
                {/* Imagen Principal */}
                <div className="relative max-h-[62vh] sm:max-h-[66vh] w-full flex items-center justify-center">
                  <img
                    src={allPhotos[galleryModalIndex]}
                    alt={`${business.name} foto ampliada ${galleryModalIndex + 1}`}
                    className="max-h-[62vh] sm:max-h-[66vh] max-w-full object-contain rounded-2xl border border-[#2d333b] shadow-2xl bg-[#090b0e]"
                  />

                  {/* Badge identificador */}
                  <div className="absolute bottom-3 left-4">
                    <span className="bg-[#0f1115]/85 border border-[#2d333b] text-[#c5a059] text-xs font-semibold px-3 py-1 rounded-full shadow-lg backdrop-blur-sm">
                      {galleryModalIndex === 0 ? 'Foto de Portada Oficial' : `Foto ${galleryModalIndex + 1} de Instalación`}
                    </span>
                  </div>
                </div>

                {/* Flechas Navegación */}
                {allPhotos.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setGalleryModalIndex((prev) => (prev === 0 ? allPhotos.length - 1 : prev - 1))}
                      className="absolute left-2 sm:left-4 top-1/2 -translate-y-1/2 bg-[#1c2128]/85 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] border border-[#2d333b] p-3 rounded-full transition-all cursor-pointer shadow-2xl z-10"
                      aria-label="Foto anterior"
                    >
                      <ChevronLeft className="w-6 h-6" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGalleryModalIndex((prev) => (prev === allPhotos.length - 1 ? 0 : prev + 1))}
                      className="absolute right-2 sm:right-4 top-1/2 -translate-y-1/2 bg-[#1c2128]/85 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] border border-[#2d333b] p-3 rounded-full transition-all cursor-pointer shadow-2xl z-10"
                      aria-label="Foto siguiente"
                    >
                      <ChevronRight className="w-6 h-6" />
                    </button>
                  </>
                )}
              </div>
            ) : (
              /* Vista Cuadrícula / Mosaico */
              <div className="w-full h-full max-h-[68vh] overflow-y-auto pr-2 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 p-2">
                {allPhotos.map((photo, pIdx) => (
                  <div
                    key={pIdx}
                    onClick={() => {
                      setGalleryModalIndex(pIdx);
                      setGalleryViewMode('carousel');
                    }}
                    className={`group relative aspect-video rounded-xl overflow-hidden border cursor-pointer transition-all duration-200 bg-[#0f1115] ${
                      pIdx === galleryModalIndex
                        ? 'border-[#c5a059] ring-2 ring-[#c5a059]/40 scale-[1.02]'
                        : 'border-[#2d333b] hover:border-[#c5a059]/60 hover:scale-[1.02]'
                    }`}
                  >
                    <img
                      src={photo}
                      alt={`${business.name} miniatura ${pIdx + 1}`}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-80 group-hover:opacity-100 transition-opacity" />
                    <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-[10px]">
                      <span className="font-bold text-[#e2e8f0] bg-black/60 px-2 py-0.5 rounded">
                        {pIdx === 0 ? 'Portada' : `Foto ${pIdx + 1}`}
                      </span>
                      <span className="text-[#c5a059] font-semibold flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <ZoomIn className="w-3 h-3" />
                        Ver
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Carrusel de Miniaturas Inferior (En modo detalle) */}
          {galleryViewMode === 'carousel' && allPhotos.length > 1 && (
            <div
              className="w-full max-w-6xl mx-auto pt-2 border-t border-[#2d333b]/80 shrink-0 flex items-center justify-center gap-2 overflow-x-auto pb-1"
              onClick={(e) => e.stopPropagation()}
            >
              {allPhotos.map((thumb, tIdx) => (
                <button
                  key={tIdx}
                  type="button"
                  onClick={() => setGalleryModalIndex(tIdx)}
                  className={`relative w-14 h-11 sm:w-18 sm:h-12 rounded-lg overflow-hidden border-2 shrink-0 transition-all cursor-pointer ${
                    tIdx === galleryModalIndex
                      ? 'border-[#c5a059] scale-105 shadow-md ring-2 ring-[#c5a059]/40'
                      : 'border-[#2d333b] opacity-60 hover:opacity-100 hover:border-[#e2e8f0]/40'
                  }`}
                >
                  <img
                    src={thumb}
                    alt={`Miniatura ${tIdx + 1}`}
                    className="w-full h-full object-cover"
                  />
                  {tIdx === 0 && (
                    <span className="absolute bottom-0 inset-x-0 bg-[#c5a059] text-[#0f1115] text-[7px] font-bold text-center uppercase tracking-tighter">
                      Portada
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

    </div>
  );
}
