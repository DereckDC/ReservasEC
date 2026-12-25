import React, { useState, useEffect } from 'react';
import {
  TrendingUp, Calendar as CalendarIcon, ClipboardList, Briefcase, Users, Info, Plus, Edit2, Trash2,
  Check, X, Award, MapPin, Phone, Star, DollarSign, Activity, Settings, PieChart as PieIcon, Download,
  Image as ImageIcon, FileText, Upload, Link, ChevronDown, ChevronRight, Banknote
} from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
  PieChart, Pie, Cell
} from 'recharts';
import { askConfirm, showNotice } from '../lib/dialogs';
import { db } from '../lib/db';
import { fileToBase64Optimized } from '../lib/imageUtils';
import {
  Business, Service, Professional, Appointment, Category, Certificate, Profile, ClientHistoryRecord
} from '../types';
import type { AdminTab } from '../App';
import { downloadTicket } from '../lib/ticket';
import { BALANCE_METHOD_LABELS, balanceDue, money, PAYMENT_STATUS_LABELS, statusLabel, withTax } from '../lib/format';
import ConfirmDialog from './ConfirmDialog';
import AnalyticsDashboard from './AnalyticsDashboard';
import PaymentSettingsPanel from './PaymentSettingsPanel';
import ScheduleSettingsPanel from './ScheduleSettingsPanel';
import BranchesPanel from './BranchesPanel';
import SubscriptionBanner from './SubscriptionBanner';
import ProfessionalScheduleEditor, { validateSchedule } from './ProfessionalScheduleEditor';
import type { Branch, ProfessionalSchedule } from '../types';
import BillingPanel from './BillingPanel';
import PlanPanel from './PlanPanel';

const AVATAR_PRESETS = [
  'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1580489944761-15a19d654956?w=150&h=150&fit=crop',
  'https://images.unsplash.com/photo-1628157582853-a796fa650a6a?w=150&h=150&fit=crop'
];

interface AdminPanelProps {
  businessId: string;
  currentUser: Profile;
  onNavigateBack: () => void;
  activeTab?: AdminTab;
  setActiveTab?: (tab: AdminTab) => void;
  onChangeBusinessId?: (id: string) => void;
}

/** Elementos retirados que conservan su historial y se pueden reactivar. */
function ArchivedList({ title, hint, items }: { title: string; hint: string; items: { id: string; name: string; onRestore: () => void }[] }) {
  if (!items.length) return null;
  return (
    <details className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 text-[#e2e8f0]">
      <summary className="text-sm font-bold cursor-pointer">{title} ({items.length})</summary>
      <p className="text-xs text-[#e2e8f0]/70 mt-2">{hint}</p>
      <ul className="mt-3 divide-y divide-[#2d333b]">
        {items.map((item) => (
          <li key={item.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
            <span className="min-w-0 truncate">{item.name}</span>
            <button type="button" onClick={item.onRestore} className="shrink-0 px-3 py-1.5 rounded-lg border border-[#c5a059]/50 text-[#c5a059] text-xs font-bold hover:bg-[#c5a059]/10 cursor-pointer">
              Reactivar
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function AdminPanel({
  businessId,
  currentUser,
  onNavigateBack,
  activeTab: controlledActiveTab,
  setActiveTab: controlledSetActiveTab,
  onChangeBusinessId
}: AdminPanelProps) {
  const [localActiveTab, setLocalActiveTab] = useState<AdminTab>('analytics');

  const activeTab = controlledActiveTab !== undefined ? controlledActiveTab : localActiveTab;
  const setActiveTab = controlledSetActiveTab !== undefined ? controlledSetActiveTab : setLocalActiveTab;

  // Datos del negocio
  const [business, setBusiness] = useState<Business | null>(null);
  const [allBusinesses, setAllBusinesses] = useState<Business[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  // Archivados: ya no se reservan, pero sus citas siguen en la agenda y las métricas
  const [archivedServices, setArchivedServices] = useState<Service[]>([]);
  const [archivedProfessionals, setArchivedProfessionals] = useState<Professional[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [professionals, setProfessionals] = useState<Professional[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [schedules, setSchedules] = useState<ProfessionalSchedule[]>([]);
  const [editingSchedule, setEditingSchedule] = useState<ProfessionalSchedule[]>([]);
  const isBranchAdmin = currentUser.role === 'branch_admin';
  const BRANCH_ADMIN_TABS = ['analytics', 'appointments', 'professionals', 'schedule'];
  const tab = isBranchAdmin && !BRANCH_ADMIN_TABS.includes(activeTab) ? 'appointments' : activeTab;
  // '' = todas las sucursales (dueño/admin). El admin de sucursal queda fijo en la suya.
  const [branchFilter, setBranchFilter] = useState<string>(isBranchAdmin ? currentUser.branch_id || '' : '');
  const activeBranches = branches.filter((b) => b.is_active);
  const defaultBranchId = branchFilter || activeBranches.find((b) => b.is_main)?.id || activeBranches[0]?.id || '';
  const branchName = (id?: string | null) => branches.find((b) => b.id === id)?.name || '';
  const [profilesList, setProfilesList] = useState<Profile[]>([]);
  const [allProfiles, setAllProfiles] = useState<Profile[]>([]);
  const [professionalProfiles, setProfessionalProfiles] = useState<Profile[]>([]);

  // Estados de Historial Clínico y Filtros de Citas
  const [aptFilter, setAptFilter] = useState<'all' | 'pending' | 'attended'>('all');
  const [attendingApt, setAttendingApt] = useState<Appointment | null>(null);
  const [clientHistory, setClientHistory] = useState<ClientHistoryRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [expandedHistoryRecords, setExpandedHistoryRecords] = useState<Record<string, boolean>>({});
  const toggleHistoryRecord = (key: string) => {
    setExpandedHistoryRecords(prev => ({
      ...prev,
      [key]: !prev[key]
    }));
  };
  const [historyForm, setHistoryForm] = useState({
    reason: '',
    clinical_picture: '',
    diagnosis: '',
    treatment: '',
    prescription: ''
  });

  // Estados para formularios/ediciones
  const [editingService, setEditingService] = useState<Partial<Service> | null>(null);
  const [editingProfessional, setEditingProfessional] = useState<Partial<Professional> | null>(null);
  const [showServiceModal, setShowServiceModal] = useState(false);
  const [showProfessionalModal, setShowProfessionalModal] = useState(false);
  const [avatarTab, setAvatarTab] = useState<'presets' | 'upload' | 'url'>('presets');

  // Cita Manual
  const [showManualBookingModal, setShowManualBookingModal] = useState(false);
  const [cancelAptTarget, setCancelAptTarget] = useState<Appointment | null>(null);
  const [balanceTarget, setBalanceTarget] = useState<Appointment | null>(null);
  const [balanceMethod, setBalanceMethod] = useState<'cash' | 'transfer' | 'card'>('cash');
  const [aptActionBusy, setAptActionBusy] = useState(false);
  const [manualBookingForm, setManualBookingForm] = useState({
    clientType: 'manual',
    selectedClientId: '',
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    selectedServiceId: '',
    selectedProfessionalId: '',
    appointmentDate: '',
    startTime: '',
    notes: '',
    branchId: ''
  });

  // Edición de información del negocio
  const [bizForm, setBizForm] = useState<Partial<Business>>({});
  const [newCert, setNewCert] = useState<Certificate>({ title: '', institution: '', year: '' });
  const [newGalleryUrl, setNewGalleryUrl] = useState('');

  // Control de origen para subida de archivos (links o local)
  const [photoSource, setPhotoSource] = useState<'link' | 'local'>('link');
  const [certSource, setCertSource] = useState<'none' | 'link' | 'local'>('none');
  const [srvImgSource, setSrvImgSource] = useState<'link' | 'local'>('link');
  const [logoSource, setLogoSource] = useState<'link' | 'local'>('link');
  const [srvGalleryMode, setSrvGalleryMode] = useState<'upload' | 'link'>('upload');
  const [srvGalleryLinkInput, setSrvGalleryLinkInput] = useState('');

  // Sube el archivo a Supabase Storage (bucket "media"); si falla, usa Base64 optimizado como respaldo
  const handleFileToBase64 = async (file: File): Promise<string> => {
    const targetBusinessId = business?.id || businessId;
    try {
      return await db.uploadMedia(targetBusinessId, file);
    } catch (err) {
      console.warn('Storage no disponible, usando Base64:', err);
      return fileToBase64Optimized(file);
    }
  };

  // Carga e inicialización
  const loadBusinessData = async () => {
    try {
      const allBiz = await db.getBusinesses();
      setAllBusinesses(allBiz);

      let activeId = businessId;
      let current = allBiz.find(b => b.id === activeId);

      // Solo el súper admin puede saltar a otro negocio si el seleccionado no existe.
      // Un administrador SIEMPRE trabaja sobre su propio negocio (multi-tenant).
      if (!current && allBiz.length > 0 && currentUser.role === 'superadmin') {
        activeId = allBiz[0].id;
        current = allBiz[0];
        if (onChangeBusinessId) {
          onChangeBusinessId(activeId);
        }
      }

      if (current) {
        setBusiness(current);
        setBizForm(current);
      } else {
        setBusiness(null);
        setBizForm({});
      }

      const srvs = await db.getServices(activeId);
      setServices(srvs.filter((s) => s.is_active !== false));
      setArchivedServices(srvs.filter((s) => s.is_active === false));

      const cats = await db.getCategories();
      setCategories(cats);

      const [allPros, emails] = await Promise.all([db.getProfessionals(activeId), db.getProfessionalEmails(activeId)]);
      const profs = allPros.map((p) => ({ ...p, email: emails[p.id] ?? p.email ?? '' }));
      setProfessionals(profs.filter((p) => p.is_active !== false));
      setArchivedProfessionals(profs.filter((p) => p.is_active === false));

      const [brs, sch] = await Promise.all([db.getBranches(activeId), db.getSchedules(profs.map((pr) => pr.id))]);
      setBranches(brs);
      setSchedules(sch);

      // Firma: getAppointments(businessId, clientId, professionalId).
      // Un profesional solo ve las citas de su propia ficha.
      const ownProfessional = profs.find(p => p.user_id === currentUser.id);
      const apts = await db.getAppointments(
        activeId,
        undefined,
        currentUser.role === 'professional' ? ownProfessional?.id : undefined
      );
      setAppointments(apts);

      const allProfs = await db.getProfiles();
      setAllProfiles(allProfs);
      setProfilesList(allProfs.filter(p => p.role === 'client'));
      setProfessionalProfiles(allProfs.filter(p => p.role === 'professional' && (!p.business_id || p.business_id === activeId)));
    } catch (err) {
      console.error('Error al cargar datos del panel de administración:', err);
    }
  };

  useEffect(() => {
    loadBusinessData();
  }, [businessId]);



  // Manejadores para Servicios
  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingService || !editingService.name) return;

    try {
      if (editingService.id) {
        await db.updateService(editingService.id, {
          ...editingService,
          image_url: editingService.image_url || '',
          image_urls: editingService.image_urls || []
        });
      } else {
        await db.createService({
          business_id: businessId,
          name: editingService.name,
          description: editingService.description || '',
          duration_minutes: editingService.duration_minutes || 30,
          price: editingService.price || 0.00,
          category_id: editingService.category_id,
          image_url: editingService.image_url || '',
          image_urls: editingService.image_urls || []
        });
      }
      setShowServiceModal(false);
      setEditingService(null);
      await loadBusinessData();
    } catch (err) {
      console.error('Error al guardar servicio:', err);
    }
  };

  const handleDeleteService = async (srv: Service) => {
    const ok = await askConfirm({
      title: `¿Quitar "${srv.name}"?`,
      message: 'Dejará de poder reservarse. Si ya tiene citas, se archiva y todo su historial se conserva. Si nunca se reservó, se elimina.',
      confirmLabel: 'Quitar servicio',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const result = await db.removeService(srv.id);
      await loadBusinessData();
      showNotice(result === 'archived' ? 'Servicio archivado. Sus citas se conservan.' : 'Servicio eliminado.', 'success');
    } catch (err: any) {
      showNotice('No se pudo quitar el servicio: ' + (err.message || err), 'error');
    }
  };

  const handleRestoreService = async (srv: Service) => {
    try {
      await db.restoreService(srv.id);
      await loadBusinessData();
      showNotice(`"${srv.name}" vuelve a estar disponible en todas las sucursales.`, 'success');
    } catch (err: any) {
      showNotice('No se pudo reactivar el servicio: ' + (err.message || err), 'error');
    }
  };

  // Manejadores para Profesionales
  const handleSaveProfessional = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProfessional || !editingProfessional.name) return;

    try {
      const scheduleError = validateSchedule(editingSchedule, activeBranches);
      if (scheduleError) {
        showNotice(scheduleError, 'error');
        return;
      }
      if (
        editingSchedule.length === 0 &&
        !(await askConfirm({
          title: 'No tiene días de atención',
          message: 'Sin un horario, nadie podrá reservar con este profesional. Puedes agregarlo después.',
          confirmLabel: 'Guardar sin horario',
        }))
      ) {
        return;
      }
      // Campos heredados (compatibilidad): se derivan del horario por sucursal
      const firstRow = editingSchedule[0];
      const legacy = {
        work_start_time: firstRow?.start_time || '09:00',
        work_end_time: firstRow?.end_time || '18:00',
        work_days: Array.from(new Set<number>(editingSchedule.map((r) => r.weekday))).sort(),
        break_start: firstRow?.break_start || null,
        break_end: firstRow?.break_end || null,
      };

      let professionalId = editingProfessional.id;
      if (editingProfessional.id) {
        await db.updateProfessional(editingProfessional.id, { ...editingProfessional, ...legacy });
      } else {
        const created = await db.createProfessional({
          business_id: businessId,
          name: editingProfessional.name,
          email: editingProfessional.email || '',
          specialty: editingProfessional.specialty || '',
          avatar_url: editingProfessional.avatar_url || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&h=150&fit=crop',
          ...legacy,
          service_ids: editingProfessional.service_ids || [],
          user_id: editingProfessional.user_id
        });
        professionalId = created.id;
      }

      // Horario por sucursal (el admin de sucursal solo modifica la suya)
      const editableIds = isBranchAdmin ? [currentUser.branch_id || ''] : activeBranches.map((b) => b.id);
      await db.saveProfessionalSchedules(
        professionalId!,
        editableIds,
        editingSchedule.filter((r) => editableIds.includes(r.branch_id))
      );

      // Cuenta vinculada: darle acceso al panel de ESTE negocio (membresía), sin tocar otros negocios.
      // Si ya es administrador del negocio, conserva su rol.
      if (editingProfessional.user_id) {
        const linked = allProfiles.find(u => u.id === editingProfessional.user_id);
        const alreadyAdminHere = linked && linked.business_id === businessId && linked.role === 'admin';
        if (!alreadyAdminHere) {
          await db.addBusinessMember(businessId, editingProfessional.user_id, 'professional');
        }
      }

      setShowProfessionalModal(false);
      setEditingProfessional(null);
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al guardar profesional:', err);
      showNotice('No se pudo guardar el profesional: ' + (err.message || err), 'error');
    }
  };

  // Vincular una cuenta existente por correo (las cuentas de otros negocios no son visibles por privacidad)
  const [linkEmail, setLinkEmail] = useState('');
  const handleLinkUserByEmail = async () => {
    if (!editingProfessional || !linkEmail.trim()) return;
    try {
      const profile = await db.findProfileByEmail(businessId, linkEmail.trim());
      if (!profile) {
        showNotice('No existe una cuenta con ese correo. La persona debe registrarse primero en ReservasEC.', 'error');
        return;
      }
      setAllProfiles(prev => (prev.some(p => p.id === profile.id) ? prev : [...prev, profile]));
      setEditingProfessional({
        ...editingProfessional,
        user_id: profile.id,
        email: editingProfessional.email || profile.email
      });
      setLinkEmail('');
    } catch (err: any) {
      showNotice(err.message || 'No se pudo buscar la cuenta.', 'error');
    }
  };

  const handleDeleteProfessional = async (prof: Professional) => {
    const ok = await askConfirm({
      title: `¿Quitar a ${prof.name}?`,
      message: 'Dejará de recibir reservas y perderá el acceso al panel. Si ya tiene citas, se desactiva y su historial se conserva.',
      confirmLabel: 'Quitar profesional',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      const result = await db.removeProfessional(prof.id);
      await loadBusinessData();
      showNotice(result === 'archived' ? 'Profesional desactivado. Sus citas se conservan.' : 'Profesional eliminado.', 'success');
    } catch (err: any) {
      showNotice(err.message || 'No se pudo quitar al profesional.', 'error');
    }
  };

  const handleRestoreProfessional = async (prof: Professional) => {
    try {
      await db.updateProfessional(prof.id, { is_active: true });
      await loadBusinessData();
      showNotice(`${prof.name} vuelve a recibir reservas. Si usaba el panel, enlaza su cuenta otra vez.`, 'success');
    } catch (err: any) {
      showNotice(err.message || 'No se pudo reactivar al profesional.', 'error');
    }
  };

  const handleSaveManualBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    const {
      clientType, selectedClientId, clientName, clientEmail, clientPhone,
      selectedServiceId, selectedProfessionalId, appointmentDate, startTime, notes
    } = manualBookingForm;

    if (!selectedServiceId || !selectedProfessionalId || !appointmentDate || !startTime) {
      showNotice('Completa todos los campos requeridos para la reserva.', 'info');
      return;
    }

    try {
      let clientId = currentUser.id;
      let finalClientName = clientName;
      let finalNotes = notes;

      if (clientType === 'existing') {
        if (!selectedClientId) {
          showNotice('Selecciona un cliente registrado.', 'info');
          return;
        }
        clientId = selectedClientId;
        const selectedProfile = profilesList.find(p => p.id === selectedClientId);
        finalClientName = selectedProfile ? selectedProfile.full_name : 'Cliente Registrado';
      } else {
        if (!clientName) {
          showNotice('Ingresa el nombre del cliente.', 'info');
          return;
        }
        finalClientName = clientName;
        // Guardar detalles del contacto en la nota de manera legible
        finalNotes = `Cliente Manual: ${clientName} (${clientPhone || 'Sin teléfono'}, ${clientEmail || 'Sin email'}).\nNotas: ${notes || 'Ninguna'}`;
      }

      // Reserva manual del personal: la base de datos impide solapamientos (restricción de exclusión),
      // aunque permite agendar fuera de las reglas públicas (p. ej. a última hora).
      await db.bookAppointment({
        serviceId: selectedServiceId,
        professionalId: selectedProfessionalId,
        date: appointmentDate,
        startTime,
        branchId: manualBookingForm.branchId || defaultBranchId,
        notes: finalNotes,
        clientId
      });

      showNotice('Reserva manual creada.', 'success');
      setShowManualBookingModal(false);
      // Resetear formulario
      setManualBookingForm({
        clientType: 'manual',
        selectedClientId: '',
        clientName: '',
        clientEmail: '',
        clientPhone: '',
        selectedServiceId: '',
        selectedProfessionalId: '',
        appointmentDate: '',
        startTime: '',
        notes: '',
        branchId: ''
      });
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al registrar reserva manual:', err);
      showNotice('No se pudo registrar la cita: ' + (err.message || err), 'error');
    }
  };

  // Manejadores de Estado de Citas (Confirmar, Cancelar, Completar)
  const handleUpdateAptStatus = async (id: string, status: Appointment['status']) => {
    try {
      await db.updateAppointmentStatus(id, status);
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al actualizar cita:', err);
      showNotice('No se pudo actualizar la cita: ' + (err.message || err), 'error');
    }
  };

  const handleCancelApt = async (id: string, reason: string) => {
    try {
      setAptActionBusy(true);
      await db.cancelAppointment(id, reason);
      setCancelAptTarget(null);
      await loadBusinessData();
    } catch (err: any) {
      setCancelAptTarget(null);
      showNotice('No se pudo cancelar la cita: ' + (err.message || err), 'error');
    } finally {
      setAptActionBusy(false);
    }
  };

  const handleMarkBalancePaid = async () => {
    if (!balanceTarget) return;
    try {
      setAptActionBusy(true);
      await db.markBalancePaid(balanceTarget.id, balanceMethod);
      setBalanceTarget(null);
      await loadBusinessData();
    } catch (err: any) {
      setBalanceTarget(null);
      showNotice('No se pudo registrar el pago del saldo: ' + (err.message || err), 'error');
    } finally {
      setAptActionBusy(false);
    }
  };

  const handleOpenAttendModal = async (apt: Appointment) => {
    setAttendingApt(apt);
    setLoadingHistory(true);
    setExpandedHistoryRecords({});
    setHistoryForm({
      reason: '',
      clinical_picture: '',
      diagnosis: '',
      treatment: '',
      prescription: ''
    });
    try {
      const histories = await db.getClientHistory(apt.client_id, businessId);
      // Las reservas manuales de personas sin cuenta comparten la cuenta de quien las creó: se separan por nombre
      const samePerson = (name?: string) => (name || '').trim().toLowerCase() === (apt.client_name || '').trim().toLowerCase();
      setClientHistory(apt.is_walk_in ? histories.filter((h) => h.appointment_id === apt.id || samePerson(h.client_name)) : histories);
    } catch (err) {
      console.error('Error al cargar historial del cliente:', err);
    } finally {
      setLoadingHistory(false);
      setShowHistoryModal(true);
    }
  };

  const handleSaveClientHistory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attendingApt) return;

    const { reason, clinical_picture, diagnosis, treatment, prescription } = historyForm;

    if (!reason || !clinical_picture || !diagnosis || !treatment) {
      showNotice('Completa todos los campos requeridos de la ficha clínica (la receta es opcional).', 'info');
      return;
    }

    try {
      await db.createClientHistory({
        client_id: attendingApt.client_id,
        client_name: attendingApt.client_name || 'Paciente',
        consultation_date: attendingApt.appointment_date,
        reason: reason,
        clinical_picture: clinical_picture,
        diagnosis: diagnosis,
        treatment: treatment,
        prescription: prescription,
        business_id: businessId,
        appointment_id: attendingApt.id,
        created_by_name: currentUser.full_name
      });

      await db.updateAppointmentStatus(attendingApt.id, 'attended');

      showNotice('Ficha clínica registrada y cita marcada como atendida.', 'success');
      setShowHistoryModal(false);
      setAttendingApt(null);
      await loadBusinessData();
    } catch (err) {
      console.error('Error al guardar ficha clínica:', err);
      showNotice('Hubo un error al guardar la ficha clínica.', 'error');
    }
  };

  // Actualizar Información Operacional y Visual del Negocio
  const handleSaveBusinessInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return;

    try {
      await db.updateBusiness(business.id, bizForm);
      showNotice('Información del negocio guardada y actualizada.', 'success');
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al actualizar info de negocio:', err);
      showNotice('Error al guardar información del negocio: ' + (err.message || err), 'error');
    }
  };

  const handleAddCertificate = async () => {
    if (!newCert.title || !newCert.institution || !newCert.year) return;
    if (!business) return;
    const currentCerts = bizForm.certificates || [];
    const updatedCerts = [...currentCerts, newCert];

    setBizForm({ ...bizForm, certificates: updatedCerts });
    setNewCert({ title: '', institution: '', year: '' });
    setCertSource('none');

    try {
      await db.updateBusiness(business.id, { ...bizForm, certificates: updatedCerts });
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al guardar certificado:', err);
      showNotice('Error al guardar certificado: ' + (err.message || err), 'error');
    }
  };

  const handleRemoveCertificate = async (idx: number) => {
    if (!business) return;
    const currentCerts = bizForm.certificates || [];
    const updatedCerts = currentCerts.filter((_, i) => i !== idx);
    setBizForm({ ...bizForm, certificates: updatedCerts });

    try {
      await db.updateBusiness(business.id, { ...bizForm, certificates: updatedCerts });
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al remover certificado:', err);
      showNotice('Error al remover certificado: ' + (err.message || err), 'error');
    }
  };

  const handleSetCoverPhoto = async (url: string) => {
    if (!business) return;
    const updatedForm = { ...bizForm, cover_url: url };
    setBizForm(updatedForm);
    try {
      await db.updateBusiness(business.id, updatedForm);
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al definir foto de portada:', err);
      showNotice('Error al definir foto de portada: ' + (err.message || err), 'error');
    }
  };

  const handleAddGalleryUrl = async () => {
    if (!newGalleryUrl) return;
    if (!business) return;
    const currentGallery = bizForm.gallery_urls || [];
    const updatedGallery = [...currentGallery, newGalleryUrl];
    const newCoverUrl = bizForm.cover_url || newGalleryUrl;

    const updatedForm = { ...bizForm, gallery_urls: updatedGallery, cover_url: newCoverUrl };
    setBizForm(updatedForm);
    setNewGalleryUrl('');

    try {
      await db.updateBusiness(business.id, updatedForm);
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al añadir foto a galería:', err);
      showNotice('Error al añadir foto a galería: ' + (err.message || err), 'error');
    }
  };

  const handleRemoveGalleryUrl = async (idx: number) => {
    if (!business) return;
    const currentGallery = bizForm.gallery_urls || [];
    const removedUrl = currentGallery[idx];
    const updatedGallery = currentGallery.filter((_, i) => i !== idx);
    let newCoverUrl = bizForm.cover_url;
    if (newCoverUrl === removedUrl) {
      newCoverUrl = updatedGallery[0] || '';
    }

    const updatedForm = { ...bizForm, gallery_urls: updatedGallery, cover_url: newCoverUrl };
    setBizForm(updatedForm);

    try {
      await db.updateBusiness(business.id, updatedForm);
      await loadBusinessData();
    } catch (err: any) {
      console.error('Error al remover foto de galería:', err);
      showNotice('Error al remover foto de galería: ' + (err.message || err), 'error');
    }
  };

  const weekDays = [
    { label: 'Lun', value: 1 },
    { label: 'Mar', value: 2 },
    { label: 'Mié', value: 3 },
    { label: 'Jue', value: 4 },
    { label: 'Vie', value: 5 },
    { label: 'Sáb', value: 6 },
    { label: 'Dom', value: 7 }
  ];

  const COLORS = ['#c5a059', '#b08d4a', '#8c6f37', '#e2e8f0', '#2d333b'];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 text-slate-900" id="admin-panel">
      <ConfirmDialog
        open={Boolean(cancelAptTarget)}
        title="¿Cancelar esta cita?"
        tone="danger"
        confirmLabel="Sí, cancelar cita"
        inputLabel="Motivo (opcional)"
        inputPlaceholder="Se enviará en el aviso al cliente"
        busy={aptActionBusy}
        onCancel={() => setCancelAptTarget(null)}
        onConfirm={(reason) => cancelAptTarget && handleCancelApt(cancelAptTarget.id, reason)}
      >
        {cancelAptTarget && (
          <>
            <p>{cancelAptTarget.client_name} · {cancelAptTarget.service_name} · {cancelAptTarget.appointment_date} {cancelAptTarget.start_time}</p>
            {Number(cancelAptTarget.amount_paid || 0) > 0 && (
              <p className="text-amber-300 font-semibold">
                El cliente pagó {money(cancelAptTarget.amount_paid)} en línea. Cancelar no devuelve el dinero. Si el cliente canceló dentro de las 24 h siguientes a su pago, le corresponde reembolso: usa "Reembolsar" en Pagos PayPhone (el mismo día) o anúlalo desde PayPhone Business.
              </p>
            )}
          </>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(balanceTarget)}
        title={balanceTarget ? `Registrar pago del saldo: ${money(balanceDue(balanceTarget))}` : ''}
        confirmLabel="Marcar como pagado"
        busy={aptActionBusy}
        onCancel={() => setBalanceTarget(null)}
        onConfirm={handleMarkBalancePaid}
      >
        {balanceTarget && (
          <>
            <p>{balanceTarget.client_name} · {balanceTarget.service_name} · {balanceTarget.appointment_date} {balanceTarget.start_time}</p>
            <p>Valor {money(withTax(balanceTarget.price_at_booking, balanceTarget))}{Number(balanceTarget.tax_rate_added) > 0 ? ' con IVA' : ''} · abonado en línea {money(balanceTarget.amount_paid)} · saldo {money(balanceDue(balanceTarget))}</p>
            <label className="block space-y-1.5 pt-1">
              <span className="block text-micro font-bold uppercase text-[#e2e8f0]/70">¿Cómo pagó el cliente?</span>
              <select
                value={balanceMethod}
                onChange={(e) => setBalanceMethod(e.target.value as 'cash' | 'transfer' | 'card')}
                className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5"
              >
                <option value="cash">Efectivo</option>
                <option value="transfer">Transferencia</option>
                <option value="card">Tarjeta en el local</option>
              </select>
            </label>
          </>
        )}
      </ConfirmDialog>
      {/* Cabecera */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-slate-200 pb-5 mb-6 gap-4">
        <div>

          <h1 className="font-display italic font-bold text-3xl text-[#7d5f1f] tracking-tight">
            {business?.name || 'Administración de Negocio'}
          </h1>
          <p className="text-slate-600 text-sm mt-1">Administra tu agenda, servicios, equipo y cobros.</p>

          {currentUser.role === 'superadmin' && (
            <div className="mt-3 flex items-center gap-2">
              <span className="text-micro font-bold text-slate-500 uppercase tracking-wider">Gestionando Empresa:</span>
              <select
                value={businessId}
                onChange={(e) => onChangeBusinessId?.(e.target.value)}
                className="text-xs font-bold bg-white border border-slate-300 text-slate-800 rounded-lg px-3 py-1.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none cursor-pointer shadow-sm"
              >
                {allBusinesses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <button
            onClick={onNavigateBack}
            className="border border-slate-300 text-slate-800 bg-white hover:bg-slate-50 font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg transition-colors shadow-sm cursor-pointer"
            id="admin-back-btn"
          >
            Volver al Catálogo
          </button>
        </div>
      </div>

      {business && !isBranchAdmin && currentUser.role !== 'professional' && tab !== 'plan' && (
        <SubscriptionBanner business={business} onChoosePlan={() => setActiveTab('plan')} />
      )}

      {/* Selector de sucursal */}
      {activeBranches.length > 1 && (
        <div className="mb-6 flex flex-wrap items-center gap-2" id="admin-branch-filter">
          <span className="text-xs font-semibold text-slate-500">Sucursal:</span>
          {isBranchAdmin ? (
            <span className="text-xs font-bold bg-[#c5a059]/15 text-[#c5a059] border border-[#c5a059]/30 rounded-full px-3 py-1">
              {branchName(branchFilter)}
            </span>
          ) : (
            <>
              <button
                onClick={() => setBranchFilter('')}
                className={`text-xs font-bold rounded-full px-3 py-1 border ${branchFilter === '' ? 'bg-[#c5a059] text-[#0f1115] border-[#c5a059]' : 'bg-white text-slate-700 border-slate-300'}`}
              >
                Todas
              </button>
              {activeBranches.map((b) => (
                <button
                  key={b.id}
                  onClick={() => setBranchFilter(b.id)}
                  className={`text-xs font-bold rounded-full px-3 py-1 border ${branchFilter === b.id ? 'bg-[#c5a059] text-[#0f1115] border-[#c5a059]' : 'bg-white text-slate-700 border-slate-300'}`}
                >
                  {b.name}
                </button>
              ))}
            </>
          )}
        </div>
      )}

      {/* CONTENIDO DEL TAB */}
      <div className="space-y-6" id="admin-tab-content">

        {/* TAB 1: ANALÍTICAS */}
        {tab === 'analytics' && business && (
          <AnalyticsDashboard
            businessId={business.id}
            branchId={branchFilter || undefined}
            showBranchBreakdown={!branchFilter && activeBranches.length > 1}
            services={services}
            professionals={professionals}
          />
        )}

        {/* TAB: SUCURSALES Y SERVICIOS POR SUCURSAL */}
        {tab === 'branches' && business && (
          <BranchesPanel business={business} services={services} onChanged={loadBusinessData} />
        )}

        {/* TAB: REGLAS DE AGENDA, FERIADOS Y EQUIPO */}
        {tab === 'schedule' && business && (
          <ScheduleSettingsPanel
            business={business}
            professionals={professionals}
            branches={branches}
            restrictToBranchId={isBranchAdmin ? currentUser.branch_id : null}
            canManageTeam={currentUser.role === 'admin' || currentUser.role === 'superadmin'}
            onSaved={loadBusinessData}
          />
        )}

        {/* TAB: FACTURACIÓN ELECTRÓNICA SRI Y DECLARACIONES */}
        {tab === 'billing' && business && (
          <BillingPanel business={business} appointments={appointments} onChanged={loadBusinessData} />
        )}

        {/* TAB: MI PLAN (pago del plan de ReservasEC) */}
        {tab === 'plan' && business && currentUser.role !== 'professional' && <PlanPanel business={business} />}

        {/* TAB: PAGOS PAYPHONE */}
        {tab === 'payments' && business && (
          <PaymentSettingsPanel businessId={business.id} services={services} onServicesChanged={loadBusinessData} />
        )}

        {/* TAB 2: GESTIÓN DE CITAS */}
        {tab === 'appointments' && (() => {
          const filteredAppointments = appointments.filter(apt => {
            if (branchFilter && apt.branch_id !== branchFilter) return false;
            if (aptFilter === 'pending') {
              return apt.status === 'pending' || apt.status === 'confirmed' || apt.status === 'reserved';
            }
            if (aptFilter === 'attended') {
              return apt.status === 'attended' || apt.status === 'completed';
            }
            return true; // 'all'
          });

          return (
            <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl shadow-xl overflow-hidden animate-in fade-in duration-200">
              <div className="p-5 border-b border-[#2d333b] bg-[#0f1115] flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div>
                  <h3 className="font-display italic font-bold text-base text-[#c5a059]">
                    {currentUser.role === 'professional' ? 'Mis citas' : 'Agenda del equipo'}
                  </h3>
                  <p className="text-xs text-[#e2e8f0]/70 mt-1">
                    {currentUser.role === 'professional'
                      ? 'Revisa tus citas asignadas, atiende a tus pacientes y gestiona sus fichas clínicas.'
                      : 'Monitorea y cambia estados en tiempo real. Los cambios activan avisos automatizados.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Filtros de Citas */}
                  <div className="flex bg-[#0f1115] border border-[#2d333b] rounded-lg p-1">
                    <button
                      onClick={() => setAptFilter('all')}
                      className={`px-3 py-1 rounded text-micro font-bold uppercase transition-all ${
                        aptFilter === 'all'
                          ? 'bg-[#c5a059] text-[#0f1115]'
                          : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                      }`}
                    >
                      Todas
                    </button>
                    <button
                      onClick={() => setAptFilter('pending')}
                      className={`px-3 py-1 rounded text-micro font-bold uppercase transition-all ${
                        aptFilter === 'pending'
                          ? 'bg-[#c5a059] text-[#0f1115]'
                          : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                      }`}
                    >
                      Pendientes
                    </button>
                    <button
                      onClick={() => setAptFilter('attended')}
                      className={`px-3 py-1 rounded text-micro font-bold uppercase transition-all ${
                        aptFilter === 'attended'
                          ? 'bg-[#c5a059] text-[#0f1115]'
                          : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                      }`}
                    >
                      Atendidas
                    </button>
                  </div>

                  {currentUser.role !== 'professional' && (
                    <button
                      onClick={() => setShowManualBookingModal(true)}
                      className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider px-3.5 py-2 rounded-lg flex items-center gap-1 shadow-md transition-all cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Cita Manual</span>
                    </button>
                  )}
                  <span className="bg-[#c5a059]/10 text-[#c5a059] border border-[#c5a059]/30 text-micro font-bold px-2.5 py-1 rounded-full uppercase tracking-wider flex items-center">
                    Al día
                  </span>
                </div>
              </div>

              {filteredAppointments.length === 0 ? (
                <div className="p-12 text-center text-[#e2e8f0]/70 bg-[#1c2128]">
                  <CalendarIcon className="w-12 h-12 text-[#2d333b] mx-auto mb-3" />
                  <span className="text-sm font-semibold">No se encontraron citas con el filtro actual.</span>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#0f1115]/50 text-micro font-bold text-[#e2e8f0]/70 uppercase border-b border-[#2d333b]">
                        <th className="p-4">Cliente / Paciente</th>
                        <th className="p-4">Servicio</th>
                        <th className="p-4">Profesional</th>
                        <th className="p-4">Fecha & Hora</th>
                        <th className="p-4">Estado</th>
                        <th className="p-4 text-right">Acciones</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2d333b] text-xs text-[#e2e8f0]/80">
                      {filteredAppointments.map((apt) => (
                        <tr key={apt.id} className="hover:bg-white/5 transition-colors">
                          <td className="p-4 font-bold text-[#e2e8f0]">
                            {apt.client_name}
                            {apt.notes && (
                              <span className="block text-micro text-[#e2e8f0]/70 font-normal mt-0.5 max-w-xs truncate" title={apt.notes}>
                                📝 "{apt.notes}"
                              </span>
                            )}
                          </td>
                          <td className="p-4">{apt.service_name}</td>
                          <td className="p-4 font-medium text-[#c5a059]">{apt.professional_name}</td>
                          <td className="p-4">
                            <span className="font-semibold block text-[#e2e8f0] whitespace-nowrap">{apt.appointment_date}</span>
                            <span className="font-mono text-[#e2e8f0]/70 text-micro">{apt.start_time} - {apt.end_time}</span>
                          </td>
                          <td className="p-4">
                            <span className={`px-2.5 py-1 rounded-full text-micro font-bold inline-block border uppercase ${
                              apt.status === 'confirmed' || apt.status === 'reserved'
                                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                                : apt.status === 'completed' || apt.status === 'attended'
                                ? 'bg-blue-500/10 text-blue-400 border-blue-500/20'
                                : apt.status === 'cancelled' || apt.status === 'no_show'
                                ? 'bg-red-500/10 text-red-400 border-red-500/20'
                                : apt.status === 'awaiting_payment'
                                ? 'bg-sky-500/10 text-sky-300 border-sky-500/20'
                                : 'bg-[#c5a059]/10 text-[#c5a059] border border-[#c5a059]/20'
                            }`}>
                              {statusLabel(apt.status)}
                            </span>
                            {apt.payment_status && apt.payment_status !== 'not_required' && (
                              <span className="block mt-1 text-micro text-sky-300/80 font-semibold">
                                {PAYMENT_STATUS_LABELS[apt.payment_status]}
                              </span>
                            )}
                            {balanceDue(apt) > 0 && !['cancelled', 'expired'].includes(apt.status) && (
                              <span className="block mt-1 text-micro text-amber-300 font-bold">
                                Abonó {money(apt.amount_paid)} · falta {money(balanceDue(apt))}
                              </span>
                            )}
                            {apt.payment_status === 'paid' && apt.balance_payment_method && (
                              <span className="block mt-1 text-micro text-emerald-300/80">
                                Saldo: {BALANCE_METHOD_LABELS[apt.balance_payment_method]}
                              </span>
                            )}
                          </td>
                          <td className="p-4 text-right">
                            <div className="flex gap-1.5 justify-end items-center">
                              {/* BOTÓN ATENDER / FICHA CLÍNICA */}
                              {(currentUser.role === 'professional' || currentUser.role === 'admin' || currentUser.role === 'superadmin') && (
                                <button
                                  onClick={() => handleOpenAttendModal(apt)}
                                  className="bg-blue-500/15 text-blue-300 border border-blue-500/35 px-2.5 py-1 rounded hover:bg-blue-500 hover:text-[#0f1115] transition-all flex items-center gap-1 text-micro font-bold cursor-pointer font-mono"
                                  title="Atender cita y ver/agregar historia clínica"
                                >
                                  <FileText className="w-3.5 h-3.5 text-blue-400" />
                                  <span>{apt.status === 'attended' || apt.status === 'completed' ? 'Ver Ficha' : 'Atender / Ficha'}</span>
                                </button>
                              )}

                              {balanceDue(apt) > 0 && !['cancelled', 'expired'].includes(apt.status) && (
                                <button
                                  onClick={() => { setBalanceMethod('cash'); setBalanceTarget(apt); }}
                                  className="bg-amber-500/15 text-amber-300 border border-amber-500/35 px-2 py-1 rounded hover:bg-amber-500/25 flex items-center gap-1 text-micro font-bold"
                                  title="El cliente pagó el saldo en el local"
                                >
                                  <Banknote className="w-3.5 h-3.5" />
                                  <span>Cobrar saldo</span>
                                </button>
                              )}

                              <button
                                onClick={() => downloadTicket(apt)}
                                className="bg-[#c5a059]/10 text-[#c5a059] border border-[#c5a059]/30 p-1.5 rounded hover:bg-[#c5a059] hover:text-[#0f1115] transition-colors"
                                title="Descargar Ticket Oficial de Cita"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>

                              {currentUser.role !== 'professional' && apt.status === 'pending' && (
                                <button
                                  onClick={() => handleUpdateAptStatus(apt.id, 'reserved')}
                                  className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-2 py-1 rounded hover:bg-emerald-500/20 flex items-center gap-1 text-micro font-bold"
                                  title="Acordar pago y Reservar"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Reservar</span>
                                </button>
                              )}

                              {currentUser.role !== 'professional' && (apt.status === 'confirmed' || apt.status === 'reserved') && (
                                <button
                                  onClick={() => handleUpdateAptStatus(apt.id, 'attended')}
                                  className="bg-blue-500/10 text-blue-400 border border-blue-500/20 px-2 py-1 rounded hover:bg-blue-500/20 flex items-center gap-1 text-micro font-bold"
                                  title="Marcar como Atendido"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Atendido</span>
                                </button>
                              )}

                              {currentUser.role !== 'professional' && (apt.status === 'confirmed' || apt.status === 'reserved') && (
                                <button
                                  onClick={() => handleUpdateAptStatus(apt.id, 'no_show')}
                                  className="bg-orange-500/10 text-orange-300 border border-orange-500/20 px-2 py-1 rounded hover:bg-orange-500/20 text-micro font-bold"
                                  title="El cliente no se presentó"
                                >
                                  No asistió
                                </button>
                              )}

                              {['pending', 'reserved', 'confirmed', 'awaiting_payment'].includes(apt.status) && (
                                <button
                                  onClick={() => setCancelAptTarget(apt)}
                                  className="bg-red-500/10 text-red-400 border border-red-500/20 p-1 rounded hover:bg-red-500/20"
                                  title="Cancelar Cita"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}

        {/* TAB 3: GESTIÓN DE SERVICIOS */}
        {tab === 'services' && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="flex justify-between items-center bg-[#1c2128] p-5 rounded-xl border border-[#2d333b] shadow-xl">
              <div>
                <h3 className="font-display italic font-bold text-base text-[#c5a059]">Catálogo de Servicios del Negocio</h3>
                <p className="text-xs text-[#e2e8f0]/70 mt-0.5">Establece duraciones exactas y tarifas para que los clientes reserven de manera automatizada.</p>
              </div>
              <button
                onClick={() => {
                  setEditingService({ name: '', description: '', duration_minutes: 30, price: 0.00, image_urls: [] });
                  setShowServiceModal(true);
                }}
                className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1 shadow-md"
              >
                <Plus className="w-4 h-4 text-[#0f1115]" />
                <span>Nuevo Servicio</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4" id="services-grid">
              {services.map((srv) => {
                return (
                  <div key={srv.id} className="bg-[#1c2128] border border-[#2d333b] p-5 rounded-xl shadow-xl flex flex-col justify-between space-y-4 hover:border-[#c5a059]/30 transition-all">
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-start">
                        <span className="text-xs text-[#e2e8f0]/70 font-semibold">Servicio</span>
                        <span className="font-mono font-bold text-sm text-[#c5a059]">${srv.price}</span>
                      </div>
                      <h4 className="font-display italic font-bold text-sm text-[#e2e8f0]">{srv.name}</h4>
                      <p className="text-xs text-[#e2e8f0]/70 line-clamp-2 leading-relaxed">{srv.description}</p>
                    </div>

                    <div className="flex justify-between items-center border-t border-[#2d333b] pt-3">
                      <span className="text-micro text-[#e2e8f0]/70 font-mono">{srv.duration_minutes} min de duración</span>
                      <div className="flex gap-1.5">
                        <button
                          onClick={() => {
                            setEditingService(srv);
                            setShowServiceModal(true);
                          }}
                          aria-label={`Editar ${srv.name}`}
                          className="p-1.5 rounded border border-[#2d333b] text-[#e2e8f0]/80 hover:bg-white/5 transition-colors"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteService(srv)}
                          aria-label={`Quitar ${srv.name}`}
                          className="p-1.5 rounded border border-red-900/30 text-red-400 hover:bg-red-500/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <ArchivedList
              title="Servicios archivados"
              hint="No se pueden reservar. Sus citas anteriores se conservan."
              items={archivedServices.map((s) => ({ id: s.id, name: s.name, onRestore: () => handleRestoreService(s) }))}
            />
          </div>
        )}

        {/* TAB 4: GESTIÓN DE PROFESIONALES */}
        {tab === 'professionals' && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center bg-[#1c2128] p-5 rounded-xl border border-[#2d333b] shadow-xl gap-4">
              <div>
                <h3 className="font-display italic font-bold text-base text-[#c5a059]">Profesionales</h3>
                <p className="text-xs text-[#e2e8f0]/70 mt-0.5">Edita sus servicios, horarios y acceso al panel.</p>
              </div>
              <button
                onClick={() => {
                  setEditingProfessional({ name: '', specialty: '', work_start_time: '09:00', work_end_time: '18:00', work_days: [1,2,3,4,5], service_ids: [] });
                  setShowProfessionalModal(true);
                }}
                className="w-full sm:w-auto bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center justify-center gap-1.5 shadow-md cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4 text-[#0f1115]" />
                <span>Nuevo Profesional</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4" id="professionals-grid">
              {professionals.map((prof) => {
                const profSchedule = schedules.filter((sch) => sch.professional_id === prof.id);
                const scheduleByBranch = activeBranches
                  .map((br) => {
                    const rows = profSchedule.filter((sch) => sch.branch_id === br.id);
                    if (!rows.length) return null;
                    const days = rows.map((r) => weekDays.find((wd) => wd.value === r.weekday)?.label).join(', ');
                    const hours = Array.from(new Set(rows.map((r) => `${r.start_time} - ${r.end_time}`))).join(' / ');
                    return { branch: br.name, days, hours };
                  })
                  .filter(Boolean) as { branch: string; days: string; hours: string }[];
                return (
                  <div key={prof.id} className="bg-[#1c2128] border border-[#2d333b] p-5 rounded-xl shadow-xl flex items-start gap-4 hover:border-[#c5a059]/30 transition-all">
                    <img
                      src={prof.avatar_url || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&fit=crop"}
                      alt={prof.name}
                      className="w-14 h-14 rounded-full object-cover border border-[#2d333b] shadow-lg shrink-0"
                      referrerPolicy="no-referrer"
                    />

                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex justify-between items-start">
                        <h4 className="font-display italic font-bold text-sm text-[#e2e8f0] truncate">{prof.name}</h4>
                        <div className="flex gap-1.5">
                          <button
                            onClick={() => {
                              setEditingProfessional({
                                ...prof,
                                service_ids: prof.service_ids || []
                              });
                              setShowProfessionalModal(true);
                            }}
                            aria-label={`Editar a ${prof.name}`}
                            className="p-1 rounded border border-[#2d333b] text-[#e2e8f0]/80 hover:bg-white/5 transition-colors cursor-pointer"
                          >
                            <Edit2 className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => handleDeleteProfessional(prof)}
                            aria-label={`Quitar a ${prof.name}`}
                            className="p-1 rounded border border-red-900/30 text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <span className="block text-xs font-semibold text-[#c5a059]">{prof.specialty}</span>
                      <span className="block text-micro text-[#e2e8f0]/70 font-mono">{prof.email}</span>

                      {prof.user_id ? (
                        <div className="flex items-center gap-1.5 mt-1 text-micro text-[#22c55e]/90 font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#22c55e]"></span>
                          <span>Enlazado: {allProfiles.find(u => u.id === prof.user_id)?.full_name || 'Cargando...'}</span>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5 mt-1 text-micro text-yellow-500/80 font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-yellow-500"></span>
                          <span>Sin cuenta de acceso enlazada</span>
                        </div>
                      )}

                      <div className="border-t border-[#2d333b] pt-2 mt-2">
                        <span className="block text-micro text-[#e2e8f0]/70 uppercase font-bold tracking-wider mb-1">Servicios Enlazados</span>
                        <div className="flex flex-wrap gap-1">
                          {services.filter(s => (prof.service_ids || []).includes(s.id)).length > 0 ? (
                            services.filter(s => (prof.service_ids || []).includes(s.id)).map(s => (
                              <span key={s.id} className="text-micro bg-[#0f1115] border border-[#2d333b] text-[#c5a059] px-2 py-0.5 rounded font-medium">
                                {s.name}
                              </span>
                            ))
                          ) : (
                            <span className="text-micro italic text-[#e2e8f0]/70">Ninguno (No tiene servicios habilitados)</span>
                          )}
                        </div>
                      </div>

                      <div className="border-t border-[#2d333b] pt-2 mt-2">
                        <span className="block text-micro text-[#e2e8f0]/70 uppercase font-bold tracking-wider">Jornada Operacional</span>
                        {scheduleByBranch.length === 0 && (
                          <span className="block mt-1 text-micro italic text-amber-300/80">Sin horario asignado</span>
                        )}
                        {scheduleByBranch.map((row) => (
                          <div key={row.branch} className="flex justify-between items-center mt-1 gap-2">
                            <span className="text-micro font-semibold text-[#e2e8f0]/70 min-w-0 truncate">
                              {activeBranches.length > 1 && <strong className="text-[#e2e8f0]">{row.branch}: </strong>}
                              {row.days}
                            </span>
                            <span className="text-micro font-mono font-bold bg-[#0f1115] border border-[#2d333b] text-[#c5a059] px-2 py-0.5 rounded shrink-0">
                              {row.hours}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            {!isBranchAdmin && (
              <ArchivedList
                title="Profesionales desactivados"
                hint="No reciben reservas ni entran al panel. Sus citas anteriores se conservan."
                items={archivedProfessionals.map((p) => ({ id: p.id, name: p.name, onRestore: () => handleRestoreProfessional(p) }))}
              />
            )}
          </div>
        )}

        {/* TAB 5: PERFIL E INFORMACIÓN DEL NEGOCIO */}
        {tab === 'info' && (
          <form onSubmit={handleSaveBusinessInfo} className="space-y-6 animate-in fade-in duration-200">
            {/* Información General */}
            <div className="bg-[#1c2128] p-6 rounded-xl border border-[#2d333b] shadow-xl space-y-4">
              <div>
                <h3 className="font-display italic font-bold text-base text-[#c5a059]">Configuración General & Operativa</h3>
                <p className="text-xs text-[#e2e8f0]/70 mt-0.5">Controla la descripción visible al cliente en el catálogo público y los datos de contacto.</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Nombre del Negocio</label>
                  <input aria-label="Nombre del Negocio"
                    type="text"
                    required
                    value={bizForm.name || ''}
                    onChange={(e) => setBizForm({ ...bizForm, name: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Slug de la URL (Único)</label>
                  <input aria-label="Slug de la URL (Único)"
                    type="text"
                    required
                    value={bizForm.slug || ''}
                    onChange={(e) => setBizForm({ ...bizForm, slug: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Categoría General</label>
                  <select aria-label="Categoría General"
                    value={bizForm.category || ''}
                    onChange={(e) => setBizForm({ ...bizForm, category: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.name} className="bg-[#16191f] text-[#e2e8f0]">{c.name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Teléfono de Soporte</label>
                  <input aria-label="Teléfono de Soporte"
                    type="text"
                    required
                    value={bizForm.phone || ''}
                    onChange={(e) => setBizForm({ ...bizForm, phone: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5 md:col-span-2">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Dirección Física</label>
                  <input aria-label="Dirección Física"
                    type="text"
                    required
                    value={bizForm.address || ''}
                    onChange={(e) => setBizForm({ ...bizForm, address: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5 md:col-span-2">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Descripción de la Empresa</label>
                  <textarea aria-label="Descripción de la Empresa"
                    rows={3}
                    required
                    value={bizForm.description || ''}
                    onChange={(e) => setBizForm({ ...bizForm, description: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                  />
                </div>

                <div className="space-y-1.5 md:col-span-2 border-t border-[#2d333b]/40 pt-4 mt-2">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Logotipo Oficial del Negocio</label>
                  <p className="text-micro text-[#e2e8f0]/70 -mt-1 mb-2">Sube una imagen cuadrada de tu logotipo o ingresa una URL web.</p>
                  <div className="flex gap-4 mb-2">
                    <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                      <input type="radio" name="logo_source" checked={logoSource === 'link'} onChange={() => setLogoSource('link')} className="accent-[#c5a059]" />
                      Enlace Web
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                      <input type="radio" name="logo_source" checked={logoSource === 'local'} onChange={() => setLogoSource('local')} className="accent-[#c5a059]" />
                      Subir Archivo Local
                    </label>
                  </div>

                  <div className="flex gap-4 items-center">
                    <div className="flex-1">
                      {logoSource === 'link' ? (
                        <input                          type="url"
                          value={bizForm.logo_url || ''}
                          onChange={(e) => setBizForm({ ...bizForm, logo_url: e.target.value })}
                          placeholder="https://images.unsplash.com/photo-..."
 aria-label="Enlace del archivo o imagen"
                          className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                        />
                      ) : (
                        <div className="border border-dashed border-[#2d333b] hover:border-[#c5a059]/40 bg-[#0f1115] rounded-lg p-3 text-center cursor-pointer transition-all relative">
                          <input
                            type="file"
                            accept="image/*"
                            onChange={async (e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                try {
                                  const base64 = await handleFileToBase64(file);
                                  setBizForm({ ...bizForm, logo_url: base64 });
                                } catch (err) {
                                  console.error('Error al cargar logo:', err);
                                  showNotice('Ocurrió un error al cargar el logo.', 'error');
                                }
                              }
                            }}
                            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                          />
                          <ImageIcon className="w-5 h-5 text-[#c5a059] mx-auto mb-1" />
                          <span className="block text-xs text-[#e2e8f0]/80 font-bold">
                            {bizForm.logo_url?.startsWith('data:') ? '¡Logotipo cargado localmente!' : 'Seleccionar Imagen del Almacenamiento'}
                          </span>
                        </div>
                      )}
                    </div>
                    {bizForm.logo_url && (
                      <div className="relative w-16 h-16 rounded-xl border border-[#2d333b] overflow-hidden bg-[#0f1115] shrink-0">
                        <img src={bizForm.logo_url} alt="Logotipo actual" className="w-full h-full object-cover" />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Galería de Fotos y Certificados */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Fotos y Portada */}
              <div className="bg-[#1c2128] p-6 rounded-xl border border-[#2d333b] shadow-xl space-y-4">
                <div>
                  <h4 className="font-display italic font-bold text-sm text-[#c5a059] flex items-center gap-1.5">
                    <Star className="w-4 h-4 text-[#c5a059] fill-current" />
                    <span>Galería de Fotos & Portada del Negocio</span>
                  </h4>
                  <p className="text-xs text-[#e2e8f0]/70 mt-0.5">
                    Sube fotos de tu negocio a la galería y selecciona directamente cuál de ellas será la <strong>Foto de Portada oficial</strong>.
                  </p>
                </div>

                {/* Vista previa de Portada Actual */}
                <div className="p-3 bg-[#0f1115] border border-[#2d333b] rounded-lg">
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-micro font-bold text-[#e2e8f0]/80 uppercase flex items-center gap-1.5">
                      <Star className="w-3.5 h-3.5 text-[#c5a059] fill-current" />
                      Foto de Portada Seleccionada
                    </span>
                    <span className="text-micro text-[#c5a059]">Visible en el catálogo público</span>
                  </div>
                  {bizForm.cover_url ? (
                    <div className="relative aspect-video w-full rounded-lg overflow-hidden border border-[#c5a059]/40 bg-[#16191f]">
                      <img src={bizForm.cover_url} alt="Portada actual" className="w-full h-full object-cover" />
                      <div className="absolute top-2 left-2 bg-[#0f1115]/90 border border-[#c5a059]/60 text-[#c5a059] text-micro font-extrabold px-2 py-0.5 rounded shadow flex items-center gap-1">
                        <Star className="w-2.5 h-2.5 fill-current" />
                        Portada Activa
                      </div>
                    </div>
                  ) : (
                    <div className="border border-dashed border-[#2d333b] rounded-lg p-4 text-center text-xs text-[#e2e8f0]/70">
                      Aún no has seleccionado una foto de portada. Agrega fotos abajo y pulsa "Fijar Portada".
                    </div>
                  )}
                </div>

                <div className="flex gap-4 mb-1">
                  <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                    <input type="radio" name="gallery_source" checked={photoSource === 'link'} onChange={() => setPhotoSource('link')} className="accent-[#c5a059]" />
                    Enlace Web
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                    <input type="radio" name="gallery_source" checked={photoSource === 'local'} onChange={() => setPhotoSource('local')} className="accent-[#c5a059]" />
                    Subir Archivo Local
                  </label>
                </div>

                {photoSource === 'link' ? (
                  <div className="flex gap-2">
                    <input                      type="url"
                      placeholder="https://ejemplo.com/foto.jpg"
 aria-label="Enlace del archivo o imagen"
                      value={newGalleryUrl}
                      onChange={(e) => setNewGalleryUrl(e.target.value)}
                      className="flex-1 text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                    />
                    <button
                      type="button"
                      onClick={handleAddGalleryUrl}
                      className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs px-4 py-2 rounded-lg transition-colors cursor-pointer"
                    >
                      Añadir
                    </button>
                  </div>
                ) : (
                  <div className="border border-dashed border-[#2d333b] hover:border-[#c5a059]/40 bg-[#0f1115] rounded-lg p-4 text-center cursor-pointer transition-all relative">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          try {
                            const base64 = await handleFileToBase64(file);
                            const currentGallery = bizForm.gallery_urls || [];
                            const updatedGallery = [...currentGallery, base64];
                            const newCoverUrl = bizForm.cover_url || base64;
                            const updatedForm = { ...bizForm, gallery_urls: updatedGallery, cover_url: newCoverUrl };
                            setBizForm(updatedForm);
                            if (business) {
                              await db.updateBusiness(business.id, updatedForm);
                              await loadBusinessData();
                            }
                            showNotice('Imagen añadida a la galería.', 'success');
                          } catch (err) {
                            console.error('Error al subir imagen de galería:', err);
                            showNotice('No se pudo cargar la imagen.', 'error');
                          }
                        }
                      }}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                    />
                    <ImageIcon className="w-6 h-6 text-[#c5a059] mx-auto mb-1.5" />
                    <span className="block text-xs text-[#e2e8f0]/80 font-bold">Seleccionar imagen del dispositivo</span>
                    <span className="block text-micro text-[#e2e8f0]/70 mt-0.5">PNG, JPG, JPEG</span>
                  </div>
                )}

                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between items-center">
                    <span className="text-micro font-bold text-[#e2e8f0]/80 uppercase block">
                      Fotos de la Galería ({(bizForm.gallery_urls || []).length})
                    </span>
                    <span className="text-micro text-[#e2e8f0]/70">Haz clic en "Fijar Portada" para cambiarla</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                    {(bizForm.gallery_urls || []).map((url, idx) => {
                      const isCover = bizForm.cover_url === url;
                      return (
                        <div
                          key={idx}
                          className={`relative aspect-video rounded-lg overflow-hidden border transition-all group ${
                            isCover
                              ? 'border-[#c5a059] ring-2 ring-[#c5a059]/50 shadow-md'
                              : 'border-[#2d333b] hover:border-[#c5a059]/40'
                          }`}
                        >
                          <img src={url} alt={`Galería ${idx + 1}`} className="w-full h-full object-cover" />

                          {/* Badge de Portada */}
                          {isCover ? (
                            <div className="absolute top-1.5 left-1.5 z-10 bg-[#c5a059] text-[#0f1115] text-micro font-extrabold px-1.5 py-0.5 rounded shadow flex items-center gap-1">
                              <Star className="w-2.5 h-2.5 fill-current" />
                              Portada
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSetCoverPhoto(url)}
                              className="absolute top-1.5 left-1.5 z-10 bg-[#0f1115]/90 hover:bg-[#c5a059] text-[#e2e8f0] hover:text-[#0f1115] text-micro font-bold px-2 py-0.5 rounded transition-all cursor-pointer border border-[#2d333b] shadow"
                              title="Seleccionar esta foto como portada"
                            >
                              Fijar Portada
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleRemoveGalleryUrl(idx)}
                            className="absolute bottom-1.5 right-1.5 z-10 bg-red-600/80 hover:bg-red-600 text-white text-micro font-bold px-2 py-0.5 rounded transition-colors cursor-pointer shadow"
                            title="Eliminar foto de la galería"
                          >
                            Eliminar
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Certificados */}
              <div className="bg-[#1c2128] p-6 rounded-xl border border-[#2d333b] shadow-xl space-y-4">
                <div>
                  <h4 className="font-display italic font-bold text-sm text-[#c5a059] flex items-center gap-1.5">
                    <Award className="w-4 h-4 text-[#c5a059] animate-pulse" />
                    <span>Certificados Profesionales & Diplomas</span>
                  </h4>
                  <p className="text-xs text-[#e2e8f0]/70 mt-0.5">Certificaciones verificadas visibles al cliente mediante popup interactivo.</p>
                </div>

                <div className="space-y-2.5 bg-[#0f1115] p-3 rounded-lg border border-[#2d333b]">
                  <input                    type="text"
                    placeholder="Título del Certificado (ej. Especialista en Colorimetría)"
 aria-label="Título del Certificado (ej. Especialista en Colorimetría)"
                    value={newCert.title}
                    onChange={(e) => setNewCert({ ...newCert, title: e.target.value })}
                    className="w-full text-xs bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-1 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input                      type="text"
                      placeholder="Institución"
 aria-label="Institución"
                      value={newCert.institution}
                      onChange={(e) => setNewCert({ ...newCert, institution: e.target.value })}
                      className="col-span-2 text-xs bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-1 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                    />
                    <input                      type="text"
                      placeholder="Año"
 aria-label="Año"
                      value={newCert.year}
                      onChange={(e) => setNewCert({ ...newCert, year: e.target.value })}
                      className="text-xs bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-1 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                    />
                  </div>

                  <div className="space-y-1.5 border-t border-[#2d333b]/60 pt-2.5">
                    <label className="block text-micro text-[#e2e8f0]/70 font-bold uppercase">Adjuntar Certificado (PDF o Foto)</label>
                    <div className="flex gap-4">
                      <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                        <input type="radio" name="cert_source" checked={certSource === 'none'} onChange={() => setCertSource('none')} className="accent-[#c5a059]" />
                        Sin Archivo
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                        <input type="radio" name="cert_source" checked={certSource === 'link'} onChange={() => setCertSource('link')} className="accent-[#c5a059]" />
                        Enlace Web
                      </label>
                      <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                        <input type="radio" name="cert_source" checked={certSource === 'local'} onChange={() => setCertSource('local')} className="accent-[#c5a059]" />
                        Subir Archivo Local
                      </label>
                    </div>

                    {certSource === 'link' && (
                      <input                        type="url"
                        placeholder="https://ejemplo.com/certificado.pdf"
 aria-label="Enlace del archivo o imagen"
                        value={newCert.file_url || ''}
                        onChange={(e) => setNewCert({ ...newCert, file_url: e.target.value, file_name: 'Documento Enlace' })}
                        className="w-full text-xs bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2 focus:ring-1 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                      />
                    )}
                    {certSource === 'local' && (
                      <div className="border border-dashed border-[#2d333b] hover:border-[#c5a059]/40 bg-[#1c2128] rounded-lg p-3 text-center cursor-pointer transition-all relative">
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              try {
                                const base64 = await handleFileToBase64(file);
                                setNewCert({ ...newCert, file_url: base64, file_name: file.name });
                              } catch (err) {
                                console.error('Error al subir certificado:', err);
                                showNotice('Ocurrió un error al cargar el archivo del certificado.', 'error');
                              }
                            }
                          }}
                          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                        />
                        <FileText className="w-5 h-5 text-[#c5a059] mx-auto mb-1" />
                        <span className="block text-xs text-[#e2e8f0]/80 font-bold truncate">
                          {newCert.file_name ? `Seleccionado: ${newCert.file_name}` : 'Seleccionar PDF o Imagen'}
                        </span>
                        <span className="block text-micro text-[#e2e8f0]/70 mt-0.5">Soporta PDF, PNG, JPG hasta 5MB</span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleAddCertificate}
                    className="w-full bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs py-2 rounded-lg transition-colors cursor-pointer"
                  >
                    Añadir Certificado
                  </button>
                </div>

                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {(bizForm.certificates || []).map((cert, idx) => (
                    <div key={idx} className="flex justify-between items-center p-2.5 border border-[#2d333b] rounded-lg bg-[#0f1115]/50">
                      <div className="min-w-0 pr-2">
                        <span className="font-bold text-xs text-[#e2e8f0] block truncate">{cert.title}</span>
                        <span className="text-micro text-[#e2e8f0]/70 block truncate">{cert.institution} • {cert.year}</span>
                        {cert.file_name && (
                          <span className="inline-flex items-center gap-0.5 text-micro bg-[#c5a059]/10 text-[#c5a059] border border-[#c5a059]/20 px-1.5 py-0.5 rounded font-mono mt-1">
                            <FileText className="w-2.5 h-2.5" /> {cert.file_name}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveCertificate(idx)}
                        className="text-red-400 hover:text-red-300 hover:underline text-micro font-bold shrink-0 cursor-pointer"
                      >
                        Remover
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Guardar cambios */}
            <div className="flex justify-end pt-4 border-t border-[#2d333b]">
              <button
                type="submit"
                className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-6 py-3 rounded-lg shadow-md transition-all active:scale-[0.98]"
              >
                Guardar Configuración General
              </button>
            </div>
          </form>
        )}

      </div>

      {/* MODAL SERVICIO (AGREGAR / EDITAR) */}
      {showServiceModal && editingService && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveService} className="bg-[#16191f] rounded-xl shadow-2xl border border-[#2d333b] max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="bg-[#0f1115] border-b border-[#2d333b] p-5 text-[#e2e8f0]">
              <h3 className="font-display italic font-bold text-base text-[#c5a059]">{editingService.id ? 'Editar Servicio' : 'Nuevo Servicio'}</h3>
              <p className="text-[#e2e8f0]/70 text-xs mt-1">Configura los detalles comerciales del servicio.</p>
            </div>

            <div className="p-5 space-y-4 max-h-[60vh] md:max-h-[70vh] overflow-y-auto pr-1">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Nombre</label>
                <input aria-label="Nombre"
                  type="text"
                  required
                  value={editingService.name || ''}
                  onChange={(e) => setEditingService({ ...editingService, name: e.target.value })}
                  className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Duración (Minutos)</label>
                  <input aria-label="Duración (Minutos)"
                    type="number"
                    required
                    min={15}
                    value={editingService.duration_minutes || 30}
                    onChange={(e) => setEditingService({ ...editingService, duration_minutes: Number(e.target.value) })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Precio ($)</label>
                  <input aria-label="Precio ($)"
                    type="number"
                    required
                    step="0.01"
                    min={0}
                    value={editingService.price || 0.00}
                    onChange={(e) => setEditingService({ ...editingService, price: Number(e.target.value) })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>
              </div>

               <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Descripción</label>
                <textarea aria-label="Descripción"
                  rows={2}
                  value={editingService.description || ''}
                  onChange={(e) => setEditingService({ ...editingService, description: e.target.value })}
                  className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Imagen del Servicio (Opcional)</label>
                <div className="flex gap-4 mb-2">
                  <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                    <input type="radio" name="srv_img_source" checked={srvImgSource === 'link'} onChange={() => setSrvImgSource('link')} className="accent-[#c5a059]" />
                    Enlace Web
                  </label>
                  <label className="flex items-center gap-1.5 text-xs text-[#e2e8f0]/80 cursor-pointer select-none">
                    <input type="radio" name="srv_img_source" checked={srvImgSource === 'local'} onChange={() => setSrvImgSource('local')} className="accent-[#c5a059]" />
                    Subir Archivo Local
                  </label>
                </div>

                {srvImgSource === 'link' ? (
                  <input                    type="url"
                    value={editingService.image_url || ''}
                    onChange={(e) => setEditingService({ ...editingService, image_url: e.target.value })}
                    placeholder="https://images.unsplash.com/photo-..."
 aria-label="Enlace del archivo o imagen"
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                  />
                ) : (
                  <div className="border border-dashed border-[#2d333b] hover:border-[#c5a059]/40 bg-[#0f1115] rounded-lg p-4 text-center cursor-pointer transition-all relative">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          try {
                            const base64 = await handleFileToBase64(file);
                            setEditingService({ ...editingService, image_url: base64 });
                          } catch (err) {
                            console.error('Error al cargar imagen de servicio:', err);
                            showNotice('No se pudo cargar la imagen.', 'error');
                          }
                        }
                      }}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                    />
                    <ImageIcon className="w-5 h-5 text-[#c5a059] mx-auto mb-1" />
                    <span className="block text-xs text-[#e2e8f0]/80 font-bold">
                      {editingService.image_url?.startsWith('data:') ? '¡Imagen cargada localmente!' : 'Seleccionar Imagen'}
                    </span>
                    <span className="block text-micro text-[#e2e8f0]/70 mt-0.5">PNG, JPG, JPEG</span>
                  </div>
                )}
                {editingService.image_url && (
                  <div className="mt-2 flex items-center gap-2 bg-[#0f1115] border border-[#2d333b] p-2 rounded-lg">
                    <div className="relative w-12 h-12 rounded overflow-hidden bg-black shrink-0">
                      <img src={editingService.image_url} alt="Previsualización" className="w-full h-full object-cover" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="block text-micro text-[#e2e8f0]/70 uppercase font-bold">Vista Previa</span>
                      <span className="block text-xs text-[#e2e8f0]/80 truncate font-mono text-micro">
                        {editingService.image_url.startsWith('data:') ? 'Imagen Base64 Local' : editingService.image_url}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Fotos adicionales del Servicio - Máximo 5 fotos */}
              <div className="space-y-2.5 border-t border-[#2d333b] pt-4">
                <div className="flex justify-between items-center">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Fotos adicionales del Servicio (Máx. 5)</label>
                  <span className="text-micro text-[#c5a059] font-mono">{(editingService.image_urls || []).length} / 5</span>
                </div>

                {/* Selector de modo: Almacén Interno o Enlace URL */}
                <div className="flex gap-2 p-0.5 bg-[#0f1115] border border-[#2d333b] rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSrvGalleryMode('upload')}
                    className={`flex-1 text-center py-1.5 rounded-md text-micro font-bold transition-all cursor-pointer ${
                      srvGalleryMode === 'upload'
                        ? 'bg-[#c5a059] text-[#0f1115]'
                        : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                    }`}
                  >
                    Almacén Interno (Subir)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSrvGalleryMode('link')}
                    className={`flex-1 text-center py-1.5 rounded-md text-micro font-bold transition-all cursor-pointer ${
                      srvGalleryMode === 'link'
                        ? 'bg-[#c5a059] text-[#0f1115]'
                        : 'text-[#e2e8f0]/70 hover:text-[#e2e8f0]'
                    }`}
                  >
                    Por Enlace Link
                  </button>
                </div>

                {(editingService.image_urls || []).length < 5 ? (
                  srvGalleryMode === 'upload' ? (
                    <div className="border border-dashed border-[#2d333b] hover:border-[#c5a059]/40 bg-[#0f1115] rounded-lg p-3 text-center cursor-pointer transition-all relative">
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        onChange={async (e) => {
                          const files = Array.from(e.target.files || []) as File[];
                          const currentGallery = editingService.image_urls || [];
                          const spaceLeft = 5 - currentGallery.length;
                          if (files.length > spaceLeft) {
                            showNotice(`Solo puedes subir hasta 5 fotos en total. Tienes espacio para ${spaceLeft} más.`, 'info');
                          }
                          const filesToProcess = files.slice(0, spaceLeft);

                          const promises = filesToProcess.map(file => handleFileToBase64(file));

                          try {
                            const base64s = await Promise.all(promises);
                            setEditingService({
                              ...editingService,
                              image_urls: [...currentGallery, ...base64s]
                            });
                          } catch (err) {
                            console.error('Error al subir imágenes del servicio:', err);
                            showNotice('Error al procesar uno o más archivos de imagen.', 'error');
                          }
                        }}
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                      <ImageIcon className="w-5 h-5 text-[#c5a059] mx-auto mb-1" />
                      <span className="block text-micro text-[#e2e8f0]/80 font-bold">Subir Fotos Adicionales</span>
                      <span className="block text-micro text-[#e2e8f0]/70 mt-0.5">PNG, JPG o JPEG (Hasta 5 fotos)</span>
                    </div>
                  ) : (
                    <div className="space-y-1.5 p-2 bg-[#0f1115] rounded-lg border border-[#2d333b]">
                      <div className="flex gap-2">
                        <input                          type="url"
                          placeholder="https://ejemplo.com/servicio.jpg"
 aria-label="Enlace del archivo o imagen"
                          value={srvGalleryLinkInput}
                          onChange={(e) => setSrvGalleryLinkInput(e.target.value)}
                          className="flex-1 text-xs bg-[#1c2128] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2 focus:ring-1 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!srvGalleryLinkInput) return;
                            const currentGallery = editingService.image_urls || [];
                            if (currentGallery.length >= 5) {
                              showNotice("Ya has alcanzado el límite de 5 fotos.", 'info');
                              return;
                            }
                            setEditingService({
                              ...editingService,
                              image_urls: [...currentGallery, srvGalleryLinkInput]
                            });
                            setSrvGalleryLinkInput('');
                          }}
                          className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] text-xs font-bold px-3 py-2 rounded-lg transition-colors cursor-pointer shrink-0"
                        >
                          Agregar
                        </button>
                      </div>
                      <span className="block text-micro text-[#e2e8f0]/70">Ingresa la URL de la imagen y presiona "Agregar"</span>
                    </div>
                  )
                ) : (
                  <div className="bg-[#c5a059]/5 border border-[#c5a059]/20 rounded-lg p-2.5 text-center text-micro text-[#c5a059] font-medium">
                    ⚠️ Has alcanzado el límite máximo de 5 fotos para el servicio.
                  </div>
                )}

                <div className="grid grid-cols-5 gap-1.5 pt-1.5">
                  {(editingService.image_urls || []).map((url, idx) => (
                    <div key={idx} className="relative aspect-square rounded overflow-hidden border border-[#2d333b] group">
                      <img src={url} alt={`Servicio ${idx + 1}`} className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => {
                          const updated = (editingService.image_urls || []).filter((_, i) => i !== idx);
                          setEditingService({ ...editingService, image_urls: updated });
                        }}
                        className="absolute inset-0 bg-red-600/95 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-micro font-bold transition-all duration-150 cursor-pointer"
                      >
                        Quitar
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="bg-[#0f1115] px-5 py-3.5 border-t border-[#2d333b] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setShowServiceModal(false); setEditingService(null); }}
                className="text-xs font-bold text-[#e2e8f0]/70 hover:text-[#e2e8f0] px-3 py-2 rounded-lg transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2 rounded-lg transition-colors"
              >
                {editingService.id ? 'Guardar Cambios' : 'Crear'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL CITA MANUAL */}
      {showManualBookingModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveManualBooking} className="bg-[#16191f] rounded-xl shadow-2xl border border-[#2d333b] max-w-lg w-full overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="bg-[#0f1115] border-b border-[#2d333b] p-5 text-[#e2e8f0]">
              <h3 className="font-display italic font-bold text-base text-[#c5a059]">Nueva Cita Manual (Admin)</h3>
              <p className="text-[#e2e8f0]/70 text-xs mt-1">Registra una cita acordada fuera de la plataforma o por vía telefónica.</p>
            </div>

            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
              {/* Tipo de Cliente */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Tipo de Cliente</label>
                <div className="flex gap-4">
                  <label className="flex items-center gap-2 text-xs text-[#e2e8f0] cursor-pointer">
                    <input
                      type="radio"
                      name="clientType"
                      value="manual"
                      checked={manualBookingForm.clientType === 'manual'}
                      onChange={(e) => setManualBookingForm({ ...manualBookingForm, clientType: e.target.value })}
                      className="accent-[#c5a059]"
                    />
                    <span>Ingresar datos manualmente</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[#e2e8f0] cursor-pointer">
                    <input
                      type="radio"
                      name="clientType"
                      value="existing"
                      checked={manualBookingForm.clientType === 'existing'}
                      onChange={(e) => setManualBookingForm({ ...manualBookingForm, clientType: e.target.value })}
                      className="accent-[#c5a059]"
                    />
                    <span>Seleccionar cliente registrado</span>
                  </label>
                </div>
              </div>

              {/* Campos cliente manual */}
              {manualBookingForm.clientType === 'manual' ? (
                <div className="space-y-3 p-3 bg-[#0f1115]/40 border border-[#2d333b] rounded-lg">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-[#e2e8f0]/70 uppercase">Nombre Completo del Cliente *</label>
                    <input aria-label="Nombre Completo del Cliente"
                      type="text"
                      required={manualBookingForm.clientType === 'manual'}
                      value={manualBookingForm.clientName}
                      onChange={(e) => setManualBookingForm({ ...manualBookingForm, clientName: e.target.value })}
                      placeholder="Ej. Juan Pérez"
                      className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-[#e2e8f0]/70 uppercase">Email (Opcional)</label>
                      <input aria-label="Email (Opcional)"
                        type="email"
                        value={manualBookingForm.clientEmail}
                        onChange={(e) => setManualBookingForm({ ...manualBookingForm, clientEmail: e.target.value })}
                        placeholder="juan@example.com"
                        className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-bold text-[#e2e8f0]/70 uppercase">Teléfono (Opcional)</label>
                      <input aria-label="Teléfono (Opcional)"
                        type="tel"
                        value={manualBookingForm.clientPhone}
                        onChange={(e) => setManualBookingForm({ ...manualBookingForm, clientPhone: e.target.value })}
                        placeholder="600123456"
                        className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5 p-3 bg-[#0f1115]/40 border border-[#2d333b] rounded-lg">
                  <label className="block text-xs font-bold text-[#e2e8f0]/70 uppercase">Seleccionar Cliente Registrado *</label>
                  <select aria-label="Seleccionar Cliente Registrado"
                    required={manualBookingForm.clientType === 'existing'}
                    value={manualBookingForm.selectedClientId}
                    onChange={(e) => setManualBookingForm({ ...manualBookingForm, selectedClientId: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  >
                    <option value="" className="bg-[#16191f]">Selecciona un cliente</option>
                    {profilesList.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#16191f]">
                        {p.full_name} ({p.email})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Sucursal */}
              {activeBranches.length > 1 && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Sucursal *</label>
                  <select aria-label="Sucursal"
                    required
                    value={manualBookingForm.branchId || defaultBranchId}
                    disabled={isBranchAdmin}
                    onChange={(e) => setManualBookingForm({ ...manualBookingForm, branchId: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.id} value={b.id} className="bg-[#16191f]">{b.name}</option>
                    ))}
                  </select>
                </div>
              )}

              {/* Servicio y Profesional */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Servicio *</label>
                  <select aria-label="Servicio"
                    required
                    value={manualBookingForm.selectedServiceId}
                    onChange={(e) => setManualBookingForm({ ...manualBookingForm, selectedServiceId: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  >
                    <option value="" className="bg-[#16191f]">Selecciona Servicio</option>
                    {services.map((s) => (
                      <option key={s.id} value={s.id} className="bg-[#16191f]">
                        {s.name} ({s.duration_minutes} min - ${s.price})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Profesional *</label>
                  <select aria-label="Profesional"
                    required
                    value={manualBookingForm.selectedProfessionalId}
                    onChange={(e) => setManualBookingForm({ ...manualBookingForm, selectedProfessionalId: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  >
                    <option value="" className="bg-[#16191f]">Selecciona Profesional</option>
                    {professionals.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#16191f]">
                        {p.name} ({p.specialty})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Fecha y Hora */}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Fecha de Cita *</label>
                  <input aria-label="Fecha de Cita"
                    type="date"
                    required
                    value={manualBookingForm.appointmentDate}
                    onChange={(e) => setManualBookingForm({ ...manualBookingForm, appointmentDate: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Hora de Inicio *</label>
                  <input aria-label="Hora de Inicio"
                    type="time"
                    required
                    value={manualBookingForm.startTime}
                    onChange={(e) => setManualBookingForm({ ...manualBookingForm, startTime: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>
              </div>

              {/* Notas */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Notas adicionales</label>
                <textarea aria-label="Notas adicionales"
                  rows={2}
                  value={manualBookingForm.notes}
                  onChange={(e) => setManualBookingForm({ ...manualBookingForm, notes: e.target.value })}
                  placeholder="Ej. Método de pago acordado en efectivo en el local."
                  className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                />
              </div>
            </div>

            <div className="bg-[#0f1115] px-5 py-3.5 border-t border-[#2d333b] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManualBookingModal(false)}
                className="text-xs font-bold text-[#e2e8f0]/70 hover:text-[#e2e8f0] px-3 py-2 rounded-lg transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2 rounded-lg transition-colors"
              >
                Agendar Cita
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL PROFESIONAL (AGREGAR / EDITAR) */}
      {showProfessionalModal && editingProfessional && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleSaveProfessional} className="bg-[#16191f] rounded-xl shadow-2xl border border-[#2d333b] max-w-md w-full overflow-hidden animate-in zoom-in-95 duration-150">
            <div className="bg-[#0f1115] border-b border-[#2d333b] p-5 text-[#e2e8f0]">
              <h3 className="font-display italic font-bold text-base text-[#c5a059]">{editingProfessional.id ? 'Editar Profesional' : 'Nuevo Profesional'}</h3>
              <p className="text-[#e2e8f0]/70 text-xs mt-1">Configura la jornada de trabajo e identidad del profesional.</p>
            </div>

            <div className="p-5 space-y-4 max-h-[60vh] md:max-h-[70vh] overflow-y-auto">
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Nombre Completo</label>
                <input aria-label="Nombre Completo"
                  type="text"
                  required
                  value={editingProfessional.name || ''}
                  onChange={(e) => setEditingProfessional({ ...editingProfessional, name: e.target.value })}
                  className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Especialidad</label>
                  <input aria-label="Especialidad"
                    type="text"
                    required
                    placeholder="Ej. Colorista Senior"
                    value={editingProfessional.specialty || ''}
                    onChange={(e) => setEditingProfessional({ ...editingProfessional, specialty: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Correo Electrónico</label>
                  <input aria-label="Correo Electrónico"
                    type="email"
                    value={editingProfessional.email || ''}
                    onChange={(e) => setEditingProfessional({ ...editingProfessional, email: e.target.value })}
                    className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Usuario de Acceso Enlazado</label>
                <select aria-label="Usuario de Acceso Enlazado"
                  value={editingProfessional.user_id || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    const linkedUser = allProfiles.find(p => p.id === val);
                    setEditingProfessional({
                      ...editingProfessional,
                      user_id: val || undefined,
                      email: editingProfessional.email || (linkedUser ? linkedUser.email : '')
                    });
                  }}
                  className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                >
                  <option value="" className="bg-[#16191f]">-- Ninguno (Solo Ficha de Profesional) --</option>

                  {/* Profesionales del mismo negocio */}
                  {allProfiles.filter(p => p.role === 'professional' && p.business_id === businessId && (!p.id || !professionals.some(prof => prof.user_id === p.id && prof.id !== editingProfessional.id))).length > 0 && (
                    <optgroup label="Profesionales de este Negocio" className="bg-[#16191f] text-[#c5a059]">
                      {allProfiles
                        .filter(p => p.role === 'professional' && p.business_id === businessId && !professionals.some(prof => prof.user_id === p.id && prof.id !== editingProfessional.id))
                        .map(p => (
                          <option key={p.id} value={p.id} className="bg-[#16191f] text-[#e2e8f0]">
                            {p.full_name} ({p.email})
                          </option>
                        ))
                      }
                    </optgroup>
                  )}

                  {/* Si es superadmin, también mostrar profesionales sin negocio asignado o de otros negocios si quiere reasignar */}
                  {currentUser.role === 'superadmin' && allProfiles.filter(p => p.role === 'professional' && p.business_id !== businessId && (!p.id || !professionals.some(prof => prof.user_id === p.id && prof.id !== editingProfessional.id))).length > 0 && (
                    <optgroup label="Profesionales de otros negocios / sin negocio (Solo Súperadmin)" className="bg-[#16191f] text-[#c5a059]">
                      {allProfiles
                        .filter(p => p.role === 'professional' && p.business_id !== businessId && !professionals.some(prof => prof.user_id === p.id && prof.id !== editingProfessional.id))
                        .map(p => (
                          <option key={p.id} value={p.id} className="bg-[#16191f] text-[#e2e8f0]">
                            {p.full_name} ({p.email}) - {p.business_id ? 'Otro negocio' : 'Sin negocio'}
                          </option>
                        ))
                      }
                    </optgroup>
                  )}

                  {/* Si es superadmin, mostrar opción de promover otros usuarios a profesional */}
                  {currentUser.role === 'superadmin' && allProfiles.filter(p => p.role !== 'professional' && !professionals.some(prof => prof.user_id === p.id && prof.id !== editingProfessional.id)).length > 0 && (
                    <optgroup label="Promover Usuario a Profesional (Solo Súperadmin)" className="bg-[#16191f] text-[#c5a059]">
                      {allProfiles
                        .filter(p => p.role !== 'professional' && !professionals.some(prof => prof.user_id === p.id && prof.id !== editingProfessional.id))
                        .map(p => (
                          <option key={p.id} value={p.id} className="bg-[#16191f] text-[#e2e8f0]">
                            {p.full_name} (Rol: {p.role === 'client' ? 'Cliente' : p.role}) - {p.email}
                          </option>
                        ))
                      }
                    </optgroup>
                  )}
                </select>
                <p className="text-micro text-[#e2e8f0]/70 mt-1">
                  {currentUser.role === 'superadmin'
                    ? 'Vincular a un usuario permite que ingrese al sistema para gestionar su agenda personal. Si seleccionas un usuario que no tiene rol profesional, el sistema lo ascenderá automáticamente.'
                    : 'Vincula este profesional a una cuenta de acceso con rol profesional asignada a este mismo negocio.'}
                </p>
                <div className="flex gap-2 pt-1">
                  <input                    type="email"
                    value={linkEmail}
                    onChange={(e) => setLinkEmail(e.target.value)}
                    placeholder="o vincula por correo: persona@correo.com"
 aria-label="o vincula por correo: persona@correo.com"
                    className="flex-1 text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleLinkUserByEmail}
                    className="px-3 text-xs font-bold rounded-lg border border-[#c5a059]/40 text-[#c5a059] hover:bg-[#c5a059] hover:text-[#0f1115]"
                  >
                    Vincular
                  </button>
                </div>
                {editingProfessional.user_id && (
                  <p className="text-micro text-emerald-300">
                    Cuenta vinculada: {allProfiles.find(p => p.id === editingProfessional.user_id)?.email || editingProfessional.user_id}
                  </p>
                )}
              </div>

              <div className="space-y-3 bg-[#0f1115] p-4 rounded-xl border border-[#2d333b]">
                <div className="flex items-center gap-4">
                  <div className="relative shrink-0">
                    {editingProfessional.avatar_url ? (
                      <img
                        src={editingProfessional.avatar_url}
                        alt="Preview"
                        referrerPolicy="no-referrer"
                        className="w-14 h-14 rounded-full object-cover border-2 border-[#c5a059] shadow-lg bg-[#16191f]"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-[#16191f] border border-[#2d333b] flex items-center justify-center text-[#e2e8f0]/70">
                        <ImageIcon className="w-6 h-6" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs font-bold text-[#e2e8f0] uppercase tracking-wide">Imagen de Perfil</label>
                    <p className="text-micro text-[#e2e8f0]/70 truncate">Elige o sube la foto del profesional.</p>
                  </div>
                </div>

                <div className="flex border-b border-[#2d333b] text-center">
                  <button
                    type="button"
                    onClick={() => setAvatarTab('presets')}
                    className={`flex-1 py-1.5 text-micro font-bold uppercase tracking-wider border-b-2 transition-all ${
                      avatarTab === 'presets'
                        ? 'border-[#c5a059] text-[#c5a059]'
                        : 'border-transparent text-[#e2e8f0]/70 hover:text-[#e2e8f0]/80'
                    }`}
                  >
                    Almacén
                  </button>
                  <button
                    type="button"
                    onClick={() => setAvatarTab('upload')}
                    className={`flex-1 py-1.5 text-micro font-bold uppercase tracking-wider border-b-2 transition-all ${
                      avatarTab === 'upload'
                        ? 'border-[#c5a059] text-[#c5a059]'
                        : 'border-transparent text-[#e2e8f0]/70 hover:text-[#e2e8f0]/80'
                    }`}
                  >
                    Subir Imagen
                  </button>
                  <button
                    type="button"
                    onClick={() => setAvatarTab('url')}
                    className={`flex-1 py-1.5 text-micro font-bold uppercase tracking-wider border-b-2 transition-all ${
                      avatarTab === 'url'
                        ? 'border-[#c5a059] text-[#c5a059]'
                        : 'border-transparent text-[#e2e8f0]/70 hover:text-[#e2e8f0]/80'
                    }`}
                  >
                    Enlace URL
                  </button>
                </div>

                {/* Contenido según la pestaña */}
                {avatarTab === 'presets' && (
                  <div className="grid grid-cols-4 gap-2 pt-1">
                    {AVATAR_PRESETS.map((url, idx) => {
                      const isSelected = editingProfessional.avatar_url === url;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setEditingProfessional({ ...editingProfessional, avatar_url: url })}
                          className={`relative rounded-full aspect-square overflow-hidden border-2 transition-all hover:scale-105 active:scale-95 ${
                            isSelected ? 'border-[#c5a059] ring-2 ring-[#c5a059]/30' : 'border-transparent hover:border-[#2d333b]'
                          }`}
                        >
                          <img
                            src={url}
                            alt={`Preset ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      );
                    })}
                  </div>
                )}

                {avatarTab === 'upload' && (
                  <div className="space-y-2 pt-1">
                    <label className="flex flex-col items-center justify-center border border-dashed border-[#2d333b] hover:border-[#c5a059]/40 bg-[#16191f] rounded-lg p-4 cursor-pointer hover:bg-white/[0.02] transition-all">
                      <Upload className="w-5 h-5 text-[#c5a059] mb-1" />
                      <span className="text-micro text-[#e2e8f0]/80 font-medium text-center">Seleccionar imagen del dispositivo</span>
                      <span className="text-micro text-[#e2e8f0]/70 mt-0.5 text-center">Formatos sugeridos: JPG, PNG, WEBP</span>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (file) {
                            try {
                              const base64 = await handleFileToBase64(file);
                              setEditingProfessional({ ...editingProfessional, avatar_url: base64 });
                            } catch (err) {
                              console.error('Error al procesar avatar:', err);
                            }
                          }
                        }}
                      />
                    </label>
                  </div>
                )}

                {avatarTab === 'url' && (
                  <div className="space-y-1.5 pt-1">
                    <input                      type="url"
                      placeholder="https://ejemplo.com/tu-foto.jpg"
 aria-label="Enlace del archivo o imagen"
                      value={editingProfessional.avatar_url || ''}
                      onChange={(e) => setEditingProfessional({ ...editingProfessional, avatar_url: e.target.value })}
                      className="w-full text-xs bg-[#16191f] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                    />
                  </div>
                )}
              </div>

              <ProfessionalScheduleEditor
                branches={activeBranches}
                value={schedules.filter((sch) => sch.professional_id === editingProfessional.id)}
                onChange={setEditingSchedule}
                editableBranchIds={isBranchAdmin ? [currentUser.branch_id || ''] : undefined}
              />

              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">Servicios Autorizados</label>
                <div className="space-y-1 max-h-36 overflow-y-auto bg-[#0f1115] border border-[#2d333b] p-3 rounded-lg">
                  {services.map((srv) => {
                    const isSelected = (editingProfessional.service_ids || []).includes(srv.id);
                    return (
                      <label key={srv.id} className="flex items-center gap-2 text-xs text-[#e2e8f0]/80 cursor-pointer select-none py-1 hover:text-[#c5a059] transition-colors">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            const currentSrvs = editingProfessional.service_ids || [];
                            const updatedSrvs = currentSrvs.includes(srv.id)
                              ? currentSrvs.filter(id => id !== srv.id)
                              : [...currentSrvs, srv.id];
                            setEditingProfessional({ ...editingProfessional, service_ids: updatedSrvs });
                          }}
                          className="rounded border-[#2d333b] bg-[#16191f] text-[#c5a059] focus:ring-[#c5a059] h-3.5 w-3.5 accent-[#c5a059]"
                        />
                        <span className="flex-1 truncate">{srv.name}</span>
                        <span className="text-[#c5a059] font-mono text-micro shrink-0">${Number(srv.price).toFixed(2)}</span>
                      </label>
                    );
                  })}
                  {services.length === 0 && (
                    <span className="text-micro text-[#e2e8f0]/70 italic">Crea servicios primero para poder vincularlos.</span>
                  )}
                </div>
              </div>
            </div>

            <div className="bg-[#0f1115] px-5 py-3.5 border-t border-[#2d333b] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setShowProfessionalModal(false); setEditingProfessional(null); }}
                className="text-xs font-bold text-[#e2e8f0]/70 hover:text-[#e2e8f0] px-3 py-2 rounded-lg transition-colors"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2 rounded-lg transition-colors"
              >
                {editingProfessional.id ? 'Guardar Cambios' : 'Crear'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL DE HISTORIA CLÍNICA Y ATENCIÓN (NUEVO) */}
      {showHistoryModal && attendingApt && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div className="bg-[#16191f] rounded-2xl shadow-2xl border border-[#2d333b] max-w-7xl w-full overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="bg-[#0f1115] border-b border-[#2d333b] p-5 flex justify-between items-start">
              <div>

                <h3 className="font-display italic font-bold text-lg text-white">Atención & Historial Clínico</h3>
                <p className="text-[#e2e8f0]/70 text-micro mt-0.5">
                  Paciente: <span className="font-bold text-[#e2e8f0]">{attendingApt.client_name}</span> &bull; Cita: <span className="font-mono text-[#c5a059]">{attendingApt.appointment_date} ({attendingApt.start_time})</span>
                </p>
              </div>
              <button
                onClick={() => { setShowHistoryModal(false); setAttendingApt(null); }}
                className="text-[#e2e8f0]/70 hover:text-white p-1 rounded-lg border border-transparent hover:border-[#2d333b] transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Dos Columnas: Izquierda (Historial Previo), Derecha (Formulario de Atención Nueva si no está atendida) */}
            <div className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 bg-[#13161c]">

              {/* HISTORIAL PREVIO (Columna Izquierda) */}
              <div className="lg:col-span-6 flex flex-col space-y-4">
                <span className="text-xs font-bold text-[#c5a059] uppercase tracking-wider block border-b border-[#2d333b] pb-2">
                  Historial Clínico del Paciente ({clientHistory.length})
                </span>

                {loadingHistory ? (
                  <div className="flex-1 flex flex-col items-center justify-center py-12 text-[#e2e8f0]/70">
                    <Activity className="w-8 h-8 animate-pulse text-[#c5a059] mb-2" />
                    <span className="text-xs font-mono">Cargando historial…</span>
                  </div>
                ) : clientHistory.length === 0 ? (
                  <div className="flex-grow flex flex-col items-center justify-center p-8 bg-[#0f1115]/50 border border-dashed border-[#2d333b] rounded-xl text-[#e2e8f0]/70">
                    <ClipboardList className="w-10 h-10 text-[#2d333b] mb-2" />
                    <span className="text-xs font-semibold text-center">Este paciente no registra consultas previas en el establecimiento.</span>
                  </div>
                ) : (
                  <div className="space-y-3 overflow-y-auto pr-1 max-h-[62vh]">
                    {clientHistory.map((item, idx) => {
                      const uniqueKey = item.id || idx.toString();
                      const isExpanded = !!expandedHistoryRecords[uniqueKey];
                      return (
                        <div
                          key={uniqueKey}
                          className="bg-[#1c2128] border border-[#2d333b] rounded-xl overflow-hidden shadow-lg hover:border-[#c5a059]/20 transition-all"
                        >
                          {/* Encabezado del registro clickeable */}
                          <button
                            type="button"
                            onClick={() => toggleHistoryRecord(uniqueKey)}
                            className="w-full text-left p-3.5 flex justify-between items-center hover:bg-[#222830] transition-colors focus:outline-none focus:ring-1 focus:ring-[#c5a059]/30"
                          >
                            <div className="flex items-center gap-3">
                              <div className="p-1.5 rounded-lg bg-[#c5a059]/10 text-[#c5a059]">
                                <ClipboardList className="w-4 h-4" />
                              </div>
                              <div className="flex flex-col">
                                <span className="text-xs font-bold text-[#c5a059] font-mono">{item.consultation_date}</span>
                                <span className="text-micro text-[#e2e8f0]/70 font-mono">Atendido por {item.created_by_name || 'Profesional'}</span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-micro text-[#e2e8f0]/70 font-mono hidden sm:inline">
                                {isExpanded ? 'Contraer' : 'Ver consulta'}
                              </span>
                              {isExpanded ? (
                                <ChevronDown className="w-4 h-4 text-[#c5a059]" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-[#e2e8f0]/70" />
                              )}
                            </div>
                          </button>

                          {/* Contenido expandible */}
                          {isExpanded && (
                            <div className="p-4 border-t border-[#2d333b]/60 space-y-3.5 bg-[#13161c]/50 animate-in fade-in slide-in-from-top-1 duration-150">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed text-[#e2e8f0]/80">
                                <div className="space-y-1">
                                  <strong className="text-[#c5a059] block text-micro uppercase font-mono tracking-wider">Motivo de consulta:</strong>
                                  <p className="text-[#e2e8f0]/70 whitespace-pre-wrap pl-1">{item.reason || 'Sin registrar'}</p>
                                </div>
                                <div className="space-y-1">
                                  <strong className="text-[#c5a059] block text-micro uppercase font-mono tracking-wider">Cuadro clínico:</strong>
                                  <p className="text-[#e2e8f0]/70 whitespace-pre-wrap pl-1">{item.clinical_picture || 'Sin registrar'}</p>
                                </div>
                                <div className="space-y-1">
                                  <strong className="text-[#c5a059] block text-micro uppercase font-mono tracking-wider">Diagnóstico:</strong>
                                  <p className="text-[#e2e8f0]/70 whitespace-pre-wrap pl-1">{item.diagnosis || 'Sin registrar'}</p>
                                </div>
                                <div className="space-y-1">
                                  <strong className="text-[#c5a059] block text-micro uppercase font-mono tracking-wider">Tratamiento:</strong>
                                  <p className="text-[#e2e8f0]/70 whitespace-pre-wrap pl-1">{item.treatment || 'Sin registrar'}</p>
                                </div>
                              </div>
                              {item.prescription && (
                                <div className="bg-[#0f1115]/80 p-2.5 rounded-lg border border-[#2d333b]/40 mt-1">
                                  <strong className="text-[#c5a059] block text-micro uppercase font-mono tracking-wider mb-1">Receta / Prescripción:</strong>
                                  <p className="text-[#e2e8f0]/70 font-mono text-micro whitespace-pre-wrap">{item.prescription}</p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* FORMULARIO DE CONSULTA ACTUAL (Columna Derecha) */}
              <div className="lg:col-span-6 flex flex-col space-y-4">
                <span className="text-xs font-bold text-[#c5a059] uppercase tracking-wider block border-b border-[#2d333b] pb-2">
                  {attendingApt.status === 'attended' || attendingApt.status === 'completed' ? 'Ficha Registrada de la Consulta' : 'Registrar Atención de Consulta Actual'}
                </span>

                {attendingApt.status === 'attended' || attendingApt.status === 'completed' ? (() => {
                  // Mostrar el registro específico de esta cita
                  const matchedRecord = clientHistory.find(h => h.appointment_id === attendingApt.id);
                  if (matchedRecord) {
                    return (
                      <div className="bg-[#1c2128] border border-blue-500/20 rounded-xl p-5 space-y-4 shadow-xl">
                        <div className="flex items-center gap-2 text-blue-400">
                          <Check className="w-4 h-4" />
                          <span className="text-xs font-bold uppercase tracking-wider">Cita Atendida & Completada</span>
                        </div>
                        <div className="space-y-3 text-xs text-[#e2e8f0]/90 leading-relaxed">
                          <div><strong className="text-[#c5a059]">Motivo de consulta:</strong> <p className="mt-0.5 text-[#e2e8f0]/70 whitespace-pre-wrap">{matchedRecord.reason}</p></div>
                          <div><strong className="text-[#c5a059]">Cuadro clínico:</strong> <p className="mt-0.5 text-[#e2e8f0]/70 whitespace-pre-wrap">{matchedRecord.clinical_picture}</p></div>
                          <div><strong className="text-[#c5a059]">Diagnóstico:</strong> <p className="mt-0.5 text-[#e2e8f0]/70 whitespace-pre-wrap">{matchedRecord.diagnosis}</p></div>
                          <div><strong className="text-[#c5a059]">Tratamiento:</strong> <p className="mt-0.5 text-[#e2e8f0]/70 whitespace-pre-wrap">{matchedRecord.treatment}</p></div>
                          <div className="bg-[#0f1115] p-3 rounded-lg border border-[#2d333b]">
                            <strong className="text-[#c5a059] block text-micro uppercase font-mono tracking-wider mb-1">Receta / Prescripción:</strong>
                            <p className="text-[#e2e8f0]/70 font-mono text-micro whitespace-pre-wrap">{matchedRecord.prescription}</p>
                          </div>
                        </div>
                      </div>
                    );
                  } else {
                    return (
                      <div className="bg-[#1c2128]/50 border border-[#2d333b] rounded-xl p-5 text-center text-[#e2e8f0]/70 flex flex-col justify-center items-center py-12">
                        <Info className="w-8 h-8 text-[#2d333b] mb-2" />
                        <span className="text-xs font-semibold">Cita atendida externamente o sin ficha adjunta registrada.</span>
                      </div>
                    );
                  }
                })() : (
                  <form onSubmit={handleSaveClientHistory} className="space-y-4 flex-1 flex flex-col justify-between">
                    <div className="space-y-3.5 overflow-y-auto max-h-[50vh] pr-1">
                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="block text-micro font-bold text-[#e2e8f0]/70 uppercase">Nombre del Paciente</label>
                          <input aria-label="Nombre del Paciente"
                            type="text"
                            disabled
                            value={attendingApt.client_name || ''}
                            className="w-full text-xs bg-[#0f1115]/50 border border-[#2d333b] text-[#e2e8f0]/70 rounded-lg p-2.5 cursor-not-allowed font-semibold"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-micro font-bold text-[#e2e8f0]/70 uppercase">Fecha de Consulta</label>
                          <input aria-label="Fecha de Consulta"
                            type="text"
                            disabled
                            value={attendingApt.appointment_date || ''}
                            className="w-full text-xs bg-[#0f1115]/50 border border-[#2d333b] text-[#e2e8f0]/70 rounded-lg p-2.5 cursor-not-allowed font-semibold"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-micro font-bold text-[#e2e8f0]/80 uppercase">Motivo de Consulta</label>
                        <textarea aria-label="Motivo de Consulta"
                          required
                          rows={2}
                          value={historyForm.reason}
                          onChange={(e) => setHistoryForm({ ...historyForm, reason: e.target.value })}
                          placeholder="Indique los síntomas principales expuestos por el paciente..."
                          className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-micro font-bold text-[#e2e8f0]/80 uppercase">Cuadro Clínico</label>
                        <textarea aria-label="Cuadro Clínico"
                          required
                          rows={2}
                          value={historyForm.clinical_picture}
                          onChange={(e) => setHistoryForm({ ...historyForm, clinical_picture: e.target.value })}
                          placeholder="Detalles del examen físico, signos vitales o estado de ingreso..."
                          className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div className="space-y-1">
                          <label className="block text-micro font-bold text-[#e2e8f0]/80 uppercase">Diagnóstico</label>
                          <textarea aria-label="Diagnóstico"
                            required
                            rows={2}
                            value={historyForm.diagnosis}
                            onChange={(e) => setHistoryForm({ ...historyForm, diagnosis: e.target.value })}
                            placeholder="Diagnóstico conclusivo o preliminar..."
                            className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-micro font-bold text-[#e2e8f0]/80 uppercase">Tratamiento</label>
                          <textarea aria-label="Tratamiento"
                            required
                            rows={2}
                            value={historyForm.treatment}
                            onChange={(e) => setHistoryForm({ ...historyForm, treatment: e.target.value })}
                            placeholder="Indicaciones, terapia o reposo recomendado..."
                            className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none placeholder-[#e2e8f0]/55"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <label className="block text-micro font-bold text-emerald-400 uppercase font-mono tracking-wider">Receta / Prescripción de Medicamentos</label>
                          <span className="text-micro text-[#e2e8f0]/70 font-mono italic">Opcional</span>
                        </div>
                        <textarea                          rows={3}
                          value={historyForm.prescription}
                          onChange={(e) => setHistoryForm({ ...historyForm, prescription: e.target.value })}
                          placeholder="Fármaco - Dosis - Frecuencia - Duración&#10;Ej. Paracetamol 500mg, 1 tableta cada 8 horas por 3 días. (Opcional)"
 aria-label="Fármaco - Dosis - Frecuencia - Duración&#10;Ej. Paracetamol 500mg, 1 tableta cada 8 horas por 3 días. (Opcional)"
                          className="w-full text-xs bg-[#0f1115] border border-emerald-500/20 text-emerald-300 rounded-lg p-2.5 focus:ring-2 focus:ring-emerald-500 focus:outline-none placeholder-emerald-500/20 font-mono"
                        />
                      </div>
                    </div>

                    <div className="pt-4 border-t border-[#2d333b]/60 flex justify-end gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => { setShowHistoryModal(false); setAttendingApt(null); }}
                        className="text-xs font-bold text-[#e2e8f0]/70 hover:text-[#e2e8f0] px-3.5 py-2.5 rounded-lg transition-colors cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="bg-blue-600 hover:bg-blue-500 active:bg-blue-700 text-white font-bold text-xs uppercase tracking-wider px-5 py-2.5 rounded-xl transition-all shadow-lg shadow-blue-500/10 cursor-pointer flex items-center gap-1.5 font-mono"
                      >
                        <Check className="w-4 h-4" />
                        <span>Completar Atención & Registrar</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>

            </div>
          </div>
        </div>
      )}

    </div>
  );
}
