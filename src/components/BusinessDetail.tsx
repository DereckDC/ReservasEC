import React, { useState, useEffect } from 'react';
import {
  ArrowLeft, MapPin, Phone, Award, Image as ImageIcon, Check, Star, Calendar as CalendarIcon, Briefcase, Clock, DollarSign,
  ChevronLeft, ChevronRight, FileText, Maximize2, Grid, X, ZoomIn, Eye
} from 'lucide-react';
import { db } from '../lib/db';
import { Branch, BranchService, Business, Service, Professional, ProfessionalSchedule, Profile } from '../types';
import BookingCalendar from './BookingCalendar';
import { useSeo } from '../lib/seo';
import ReviewList from './ReviewList';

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

  // Catálogo de la sucursal elegida: solo servicios activos allí y con su precio propio
  const services: Service[] = React.useMemo(() => {
    if (!selectedBranch) return allServices;
    return allServices
      .map((srv) => {
        const row = branchServices.find((bs) => bs.branch_id === selectedBranch.id && bs.service_id === srv.id);
        if (row && !row.is_active) return null;
        return row && row.price_override !== null ? { ...srv, price: row.price_override } : srv;
      })
      .filter(Boolean) as Service[];
  }, [allServices, branchServices, selectedBranch]);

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
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [showCertModal, setShowCertModal] = useState<boolean>(false);
  const [showGalleryModal, setShowGalleryModal] = useState<boolean>(false);
  const [galleryModalIndex, setGalleryModalIndex] = useState<number>(0);
  const [galleryViewMode, setGalleryViewMode] = useState<'carousel' | 'grid'>('carousel');
  const [loading, setLoading] = useState<boolean>(true);
  const [currentPhotoIndex, setCurrentPhotoIndex] = useState<number>(0);
  const [activeServiceImages, setActiveServiceImages] = useState<Record<string, string>>({});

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

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 animate-in fade-in duration-200" id="business-detail">

      {/* Botón Volver */}
      <button
        onClick={onBack}
        className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider bg-[#1c2128] border border-[#2d333b] hover:border-[#c5a059] text-[#e2e8f0]/80 hover:text-[#c5a059] px-4 py-2.5 rounded-xl transition-all shadow-md cursor-pointer w-fit"
        id="detail-back-btn"
      >
        <ArrowLeft className="w-4 h-4 text-[#c5a059]" />
        <span>Volver al Catálogo</span>
      </button>

      {/* TODAS LAS FOTOS EN LA PARTE SUPERIOR (CARRUSEL UNO POR UNO) */}
      {(() => {
        if (allPhotos.length === 0) {
          return (
            <div className="space-y-3" id="top-gallery-carousel">
              <div className="flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-[#c5a059]" />
                <span className="text-[10px] font-bold text-[#c5a059] uppercase tracking-wider block">Galería del Establecimiento</span>
              </div>
              <div className="relative aspect-video sm:aspect-[21/9] w-full rounded-2xl overflow-hidden border border-[#2d333b] bg-gradient-to-br from-[#1c2128] to-[#0f1115] flex flex-col items-center justify-center text-[#e2e8f0]/30 shadow-lg">
                <ImageIcon className="w-10 h-10 text-[#c5a059]/40 mb-2" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#c5a059]/60">Sin fotos cargadas</span>
              </div>
            </div>
          );
        }

        const safeIndex = currentPhotoIndex % allPhotos.length;

        const handlePrevPhoto = () => {
          setCurrentPhotoIndex((prev) => (prev === 0 ? allPhotos.length - 1 : prev - 1));
        };

        const handleNextPhoto = () => {
          setCurrentPhotoIndex((prev) => (prev === allPhotos.length - 1 ? 0 : prev + 1));
        };

        const handleOpenCatalog = (indexToOpen = safeIndex) => {
          setGalleryModalIndex(indexToOpen);
          setShowGalleryModal(true);
        };

        return (
          <div className="space-y-3" id="top-gallery-carousel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Título de Galería del Establecimiento ahora clickeable con indicador */}
              <button
                type="button"
                onClick={() => handleOpenCatalog(safeIndex)}
                className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1c2128] hover:bg-[#2d333b] border border-[#2d333b] hover:border-[#c5a059]/60 text-[#c5a059] transition-all cursor-pointer group shadow-sm text-left"
                title="Hacer clic para abrir el catálogo y ver fotos del establecimiento"
                id="open-gallery-title-btn"
              >
                <div className="w-6 h-6 rounded-lg bg-[#c5a059]/15 flex items-center justify-center text-[#c5a059] group-hover:scale-110 transition-transform">
                  <ImageIcon className="w-3.5 h-3.5" />
                </div>
                <span className="text-xs sm:text-sm font-bold uppercase tracking-wider block">
                  Galería del Establecimiento
                </span>
                <span className="text-[10px] font-bold bg-[#c5a059]/20 text-[#c5a059] group-hover:bg-[#c5a059] group-hover:text-[#0f1115] px-2.5 py-0.5 rounded-full flex items-center gap-1 transition-all ml-1">
                  <Maximize2 className="w-3 h-3" />
                  Abrir Catálogo
                </span>
              </button>

              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-[#c5a059] font-bold bg-[#1c2128] px-3 py-1.5 rounded-xl border border-[#2d333b]">
                  {safeIndex + 1} de {allPhotos.length} fotos
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setGalleryViewMode('grid');
                    handleOpenCatalog(safeIndex);
                  }}
                  className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[#e2e8f0]/80 hover:text-[#c5a059] bg-[#1c2128] hover:bg-[#2d333b] border border-[#2d333b] hover:border-[#c5a059]/40 px-3 py-1.5 rounded-xl transition-all cursor-pointer"
                  title="Ver todas las fotos en mosaico"
                >
                  <Grid className="w-3.5 h-3.5 text-[#c5a059]" />
                  <span>Ver Mosaico</span>
                </button>
              </div>
            </div>

            {/* Contenedor Principal del Carrusel (Click abre el catálogo) */}
            <div
              onClick={() => handleOpenCatalog(safeIndex)}
              className="relative aspect-video sm:aspect-[21/9] w-full rounded-2xl overflow-hidden border border-[#2d333b] bg-[#0f1115] shadow-lg group cursor-pointer"
              title="Haz clic para abrir el catálogo y ver fotos en alta definición"
            >
              <img
                src={allPhotos[safeIndex]}
                alt={`${business.name} foto ${safeIndex}`}
                className="w-full h-full object-cover transition-all duration-500 ease-in-out group-hover:scale-[1.01]"
              />

              {/* Degradado inferior */}
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/20 pointer-events-none" />

              {/* Botón flotante para abrir catálogo */}
              <div className="absolute top-4 right-4 z-10">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenCatalog(safeIndex);
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/65 hover:bg-[#c5a059] text-white hover:text-[#0f1115] backdrop-blur-md border border-white/10 hover:border-[#c5a059] text-xs font-bold shadow-lg transition-all cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Ver Catálogo</span>
                </button>
              </div>

              {/* Controles de Navegación */}
              {allPhotos.length > 1 && (
                <>
                  {/* Flecha Izquierda */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePrevPhoto();
                    }}
                    className="absolute left-4 top-1/2 -translate-y-1/2 bg-[#0f1115]/80 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] p-2.5 rounded-full border border-[#2d333b] transition-all cursor-pointer opacity-85 hover:opacity-100 shadow-lg z-10"
                    aria-label="Foto anterior"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>

                  {/* Flecha Derecha */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNextPhoto();
                    }}
                    className="absolute right-4 top-1/2 -translate-y-1/2 bg-[#0f1115]/80 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] p-2.5 rounded-full border border-[#2d333b] transition-all cursor-pointer opacity-85 hover:opacity-100 shadow-lg z-10"
                    aria-label="Foto siguiente"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}

              {/* Etiqueta de la Foto y ayuda de click */}
              <div className="absolute bottom-4 left-6 flex items-center gap-2">
                <span className="text-[10px] font-bold text-[#e2e8f0] bg-[#0f1115]/85 border border-[#2d333b] px-3 py-1 rounded-full uppercase tracking-wider shadow-sm backdrop-blur-sm">
                  {safeIndex === 0 ? 'Foto de Portada' : `Instalación ${safeIndex}`}
                </span>
                <span className="hidden sm:inline-flex text-[10px] text-[#c5a059] bg-[#0f1115]/85 border border-[#c5a059]/30 px-2.5 py-1 rounded-full items-center gap-1 backdrop-blur-sm">
                  <ZoomIn className="w-3 h-3" />
                  Clic para abrir catálogo
                </span>
              </div>

              {/* Indicadores en forma de puntos (Bullets) */}
              {allPhotos.length > 1 && (
                <div
                  className="absolute bottom-4 right-6 flex gap-1.5 bg-[#0f1115]/70 px-3 py-1.5 rounded-full border border-white/5 backdrop-blur-sm z-10"
                  onClick={(e) => e.stopPropagation()}
                >
                  {allPhotos.map((_, dotIdx) => (
                    <button
                      key={dotIdx}
                      type="button"
                      onClick={() => setCurrentPhotoIndex(dotIdx)}
                      className={`h-2 rounded-full transition-all cursor-pointer ${
                        dotIdx === safeIndex ? 'bg-[#c5a059] w-4' : 'bg-[#e2e8f0]/40 hover:bg-[#e2e8f0]/70 w-2'
                      }`}
                      aria-label={`Ir a foto ${dotIdx + 1}`}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Cabecera del Negocio (Título, Logo, Contacto y Diplomas) */}
      <div className="relative rounded-2xl overflow-hidden border border-[#2d333b] shadow-xl bg-[#1c2128] p-6 sm:p-8">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="flex items-center gap-4">
            {business.logo_url ? (
              <img
                src={business.logo_url}
                alt={`${business.name} logo`}
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover border-2 border-[#2d333b] bg-[#16191f] shadow-2xl shrink-0"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl border-2 border-[#2d333b] bg-gradient-to-br from-[#16191f] to-[#0f1115] shadow-2xl shrink-0 flex items-center justify-center text-3xl font-bold uppercase text-[#c5a059] select-none">
                {business.name.charAt(0)}
              </div>
            )}
            <div className="space-y-1.5">
              <span className="bg-[#c5a059] text-[#0f1115] text-[9px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                {business.category}
              </span>
              <h1 className="font-display italic font-bold text-2xl sm:text-3xl tracking-tight leading-tight text-[#c5a059]">{business.name}</h1>
              <p className="text-xs text-[#e2e8f0]/60 max-w-2xl">{business.description}</p>

              <div className="flex flex-wrap gap-2.5 pt-2">
                <a
                  href={contactMaps || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(contactAddress)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-[#16191f] hover:bg-[#2d333b] border border-[#2d333b] hover:border-[#c5a059]/40 text-[#e2e8f0] hover:text-[#c5a059] font-medium text-xs rounded-xl transition-all shadow-sm cursor-pointer select-none group/map-btn"
                  title="Ver ubicación en Google Maps"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#c5a059] group-hover/map-btn:scale-110 transition-transform" />
                  <span>📍 {multiBranch && selectedBranch ? `${selectedBranch.name}: ` : 'Dirección: '}{contactAddress}</span>
                </a>
                <a
                  href={getWhatsAppUrl(contactPhone)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-[#16191f] hover:bg-[#2d333b] border border-[#2d333b] hover:border-[#c5a059]/40 text-[#e2e8f0] hover:text-[#c5a059] font-medium text-xs rounded-xl transition-all shadow-sm cursor-pointer select-none group/phone-btn"
                  title="Contactar por WhatsApp"
                >
                  <Phone className="w-3.5 h-3.5 text-[#c5a059] group-hover/phone-btn:scale-110 transition-transform" />
                  <span>📞 Tel: {contactPhone}</span>
                </a>
              </div>
            </div>
          </div>

          {/* Botones de diplomas */}
          <div className="shrink-0">
            <button
              onClick={() => setShowCertModal(true)}
              className="bg-[#c5a059]/10 text-[#c5a059] hover:bg-[#c5a059] hover:text-[#0f1115] border border-[#c5a059]/30 font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5 shadow-md transition-all cursor-pointer"
              id="view-diplomas-btn"
            >
              <Award className="w-4 h-4" />
              <span>Certificados y Diplomas</span>
            </button>
          </div>
        </div>
      </div>

      {/* Selector de sucursal (solo si el negocio tiene varias) */}
      {multiBranch && (
        <div className="space-y-3" id="branch-selector">
          <h3 className="font-display italic font-bold text-lg text-[#c5a059]">Elige la sucursal</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {branches.map((br) => {
              const active = br.id === selectedBranchId;
              return (
                <button
                  key={br.id}
                  type="button"
                  onClick={() => {
                    setSelectedBranchId(br.id);
                    setSelectedService(null);
                    onBranchChange?.(br.slug);
                  }}
                  aria-pressed={active}
                  className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#c5a059]/10 border-[#c5a059] ring-2 ring-[#c5a059]/20'
                      : 'bg-[#1c2128] border-[#2d333b] hover:border-[#c5a059]/40'
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className={`font-bold text-sm ${active ? 'text-[#c5a059]' : 'text-[#e2e8f0]'}`}>{br.name}</span>
                    {active && <Check className="w-4 h-4 text-[#c5a059]" />}
                  </span>
                  <span className="mt-1 flex items-start gap-1.5 text-xs text-[#e2e8f0]/60">
                    <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[#c5a059]/70" />
                    {br.address}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Selección de Servicios (Renderizado en Tarjetas Modernas con Imagen) */}
      <div className="space-y-4">
        <div className="border-b border-[#2d333b] pb-2 flex justify-between items-center">
          <div>
            <h3 className="font-display italic font-bold text-lg text-[#c5a059]">Paso 1: Selecciona un Servicio</h3>
          </div>
          {selectedService && (
            <button
              onClick={() => setSelectedService(null)}
              className="text-xs font-bold text-[#c5a059] hover:bg-[#c5a059]/20 hover:text-[#e2e8f0] bg-[#c5a059]/10 border border-[#c5a059]/30 px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer transition-colors"
              id="change-service-btn"
            >
              Cambiar Servicio
            </button>
          )}
        </div>

        {selectedService ? (
          /* PASO 1 MINIMIZADO */
          <div className="bg-[#0f1115] border border-[#c5a059]/60 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 shadow-lg animate-in fade-in duration-250">
            <div className="flex items-start sm:items-center gap-4">
              {selectedService.image_url ? (
                <img
                  src={selectedService.image_url}
                  alt={selectedService.name}
                  className="w-14 h-14 rounded-lg object-cover border border-[#2d333b] shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-lg border border-[#2d333b] bg-gradient-to-br from-[#16191f] to-[#0f1115] shrink-0 flex items-center justify-center text-[#c5a059] select-none">
                  <ImageIcon className="w-6 h-6" />
                </div>
              )}
              <div className="space-y-0.5">
                <h4 className="font-display italic font-bold text-base text-[#e2e8f0]">{selectedService.name}</h4>
                <p className="text-xs text-[#e2e8f0]/60 line-clamp-1 max-w-xl">{selectedService.description}</p>
              </div>
            </div>

            <div className="flex items-center gap-4 self-end sm:self-auto border-t sm:border-t-0 pt-2 sm:pt-0 w-full sm:w-auto justify-between sm:justify-start">
              <div className="text-left sm:text-right">
                <span className="block text-[8px] text-[#e2e8f0]/40 font-mono uppercase">Precio / Duración</span>
                <div className="flex items-center gap-1.5 font-mono">
                  <span className="font-bold text-sm text-[#c5a059]">${selectedService.price}</span>
                  <span className="text-xs text-[#e2e8f0]/50">• {selectedService.duration_minutes} min</span>
                </div>
              </div>
              <button
                onClick={() => setSelectedService(null)}
                className="text-[10px] font-bold uppercase tracking-wider bg-white/5 border border-[#2d333b] text-[#e2e8f0] px-3 py-2 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
              >
                Cambiar
              </button>
            </div>
          </div>
        ) : (
          /* PASO 1 EXPANDIDO (GRILLA COMPLETA) */
          services.length === 0 ? (
            <div className="text-center py-12 text-[#e2e8f0]/40 bg-[#1c2128] border border-dashed border-[#2d333b] rounded-2xl">
              <Briefcase className="w-10 h-10 mx-auto mb-2 text-[#2d333b]" />
              <span className="text-xs font-semibold">Este negocio aún no tiene servicios publicados.</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6" id="detail-services-list">
              {services.map((srv) => {
                const isSelected = selectedService?.id === srv.id;
                return (
                  <div
                    key={srv.id}
                    onClick={() => setSelectedService(srv)}
                    className={`bg-[#1c2128] border rounded-2xl overflow-hidden shadow-lg hover:shadow-2xl hover:scale-[1.02] cursor-pointer transition-all duration-200 flex flex-col justify-between ${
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
                          ${srv.price}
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
      </div>

      {/* PASO FINAL: CALENDARIO DE RESERVA - SE MUESTRA MUCHO MÁS GRANDE Y DEBAJO */}
      <div className="pt-4 border-t border-[#2d333b]">
        {selectedService ? (
          <div className="bg-[#1c2128] border border-[#c5a059]/30 rounded-2xl p-6 md:p-8 shadow-2xl animate-in slide-in-from-bottom duration-300 space-y-6" id="booking-wizard-step">
            <div className="border-b border-[#2d333b] pb-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
              <div>
                <h3 className="font-display italic font-bold text-xl text-[#c5a059] flex items-center gap-2">
                  <CalendarIcon className="w-5 h-5 text-[#c5a059]" />
                  <span>Reserva tu cita para: {selectedService.name}</span>
                </h3>
                <p className="text-xs text-[#e2e8f0]/60 mt-1">
                  Elige un profesional de la empresa, selecciona tu día de preferencia en el calendario y escoge una hora disponible.
                </p>
              </div>

              <div className="bg-[#0f1115] border border-[#2d333b] px-4 py-2.5 rounded-xl flex items-center gap-4">
                <div className="text-right">
                  <span className="text-[10px] text-[#e2e8f0]/40 uppercase block">Total a pagar</span>
                  <span className="text-sm font-mono font-bold text-[#c5a059]">${selectedService.price}</span>
                </div>
                <div className="h-6 w-px bg-[#2d333b]" />
                <div>
                  <span className="text-[10px] text-[#e2e8f0]/40 uppercase block">Duración</span>
                  <span className="text-xs font-semibold text-[#e2e8f0]">{selectedService.duration_minutes} minutos</span>
                </div>
              </div>
            </div>

            {/* Calendario de Reserva expandido al 100% de ancho */}
            <div className="w-full">
              <BookingCalendar
                business={business}
                branch={selectedBranch}
                schedules={schedules}
                service={selectedService}
                currentUser={currentUser}
                onRequireAuth={onRequireAuth}
                onSuccess={onSuccessBooking}
              />
            </div>
          </div>
        ) : (
          <div className="bg-[#1c2128] border border-dashed border-[#2d333b] rounded-2xl p-8 text-center flex flex-col justify-center items-center h-48">
            <div className="bg-[#0f1115] text-[#c5a059]/55 p-3 rounded-full border border-[#2d333b] shadow-sm mb-3">
              <CalendarIcon className="w-6 h-6" />
            </div>
            <h4 className="font-display italic font-bold text-sm text-[#c5a059]/80">Paso 2: Reserva de Agenda</h4>
            <p className="text-xs text-[#e2e8f0]/50 mt-1 max-w-sm leading-relaxed">
              Selecciona primero uno de los servicios en las tarjetas superiores para habilitar el calendario de reservas en tamaño expandido.
            </p>
          </div>
        )}
      </div>

      {/* Sección Inferior: Reseñas Verificadas */}
      <div className="border-t border-[#2d333b] pt-8">
        <ReviewList businessId={business.id} />
      </div>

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
