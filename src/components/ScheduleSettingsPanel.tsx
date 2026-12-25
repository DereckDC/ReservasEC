import React, { useEffect, useState } from 'react';
import { CalendarOff, Clock, Loader2, Save, Trash2, UserPlus, Users } from 'lucide-react';
import { db } from '../lib/db';
import { askConfirm } from '../lib/dialogs';
import { formatDateLong } from '../lib/format';
import { Branch, Business, BusinessClosure, BusinessMember, Professional } from '../types';

interface ScheduleSettingsPanelProps {
  business: Business;
  professionals: Professional[];
  branches: Branch[];
  /** Administrador de sucursal: solo gestiona los feriados de su sucursal; no edita reglas ni equipo. */
  restrictToBranchId?: string | null;
  canManageTeam: boolean;
  onSaved: () => void;
}

const inputClass =
  'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

const ROLE_LABELS: Record<BusinessMember['role'], string> = {
  owner: 'Propietario',
  admin: 'Administrador',
  branch_admin: 'Admin. de sucursal',
  professional: 'Profesional',
};

export default function ScheduleSettingsPanel({ business, professionals, branches, restrictToBranchId, canManageTeam, onSaved }: ScheduleSettingsPanelProps) {
  const [rules, setRules] = useState({
    slot_interval_minutes: business.slot_interval_minutes ?? null,
    buffer_minutes: business.buffer_minutes ?? 15,
    min_advance_minutes: business.min_advance_minutes ?? 60,
    max_advance_days: business.max_advance_days ?? 60,
    cancellation_hours: business.cancellation_hours ?? 12,
    auto_confirm: business.auto_confirm ?? true,
  });
  const [closures, setClosures] = useState<BusinessClosure[]>([]);
  const [newClosure, setNewClosure] = useState({ closure_date: '', professional_id: '', branch_id: restrictToBranchId || '', reason: '' });
  const [members, setMembers] = useState<BusinessMember[]>([]);
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'admin' | 'branch_admin' | 'professional'>('admin');
  const [memberBranch, setMemberBranch] = useState('');
  const activeBranches = branches.filter((b) => b.is_active);
  const multiBranch = activeBranches.length > 1;
  const branchName = (id?: string | null) => branches.find((b) => b.id === id)?.name;
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    const [c, m] = await Promise.all([db.getClosures(business.id), db.getBusinessMembers(business.id)]);
    setClosures(restrictToBranchId ? c.filter((x) => !x.branch_id || x.branch_id === restrictToBranchId) : c);
    setMembers(m);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [business.id]);

  const notify = (type: 'ok' | 'error', text: string) => setMessage({ type, text });

  const saveRules = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      await db.updateBusiness(business.id, {
        ...rules,
        slot_interval_minutes: rules.slot_interval_minutes || null,
      });
      notify('ok', 'Reglas de agenda guardadas.');
      onSaved();
    } catch (err: any) {
      notify('error', err.message);
    } finally {
      setSaving(false);
    }
  };

  const addClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClosure.closure_date) return;
    try {
      await db.createClosure({
        business_id: business.id,
        closure_date: newClosure.closure_date,
        professional_id: newClosure.professional_id || null,
        branch_id: newClosure.branch_id || null,
        reason: newClosure.reason,
      });
      setNewClosure({ closure_date: '', professional_id: '', branch_id: restrictToBranchId || '', reason: '' });
      await load();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const removeClosure = async (id: string) => {
    try {
      await db.deleteClosure(id);
      await load();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const addMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const profile = await db.findProfileByEmail(business.id, memberEmail);
      if (!profile) {
        notify('error', 'No existe una cuenta con ese correo. Pide a la persona que se registre primero en ReservasEC.');
        return;
      }
      if (memberRole === 'branch_admin' && !memberBranch) {
        notify('error', 'Elige la sucursal que administrará esta persona.');
        return;
      }
      await db.addBusinessMember(business.id, profile.id, memberRole, memberRole === 'branch_admin' ? memberBranch : null);
      setMemberEmail('');
      notify('ok', `${profile.full_name} ahora es ${ROLE_LABELS[memberRole].toLowerCase()} del negocio.`);
      await load();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  const removeMember = async (member: BusinessMember) => {
    const ok = await askConfirm({
      title: `¿Quitar a ${member.full_name || member.email} del equipo?`,
      message: 'Ya no podrá entrar al panel de este negocio.',
      confirmLabel: 'Quitar del equipo',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await db.removeBusinessMember(business.id, member.user_id);
      await load();
    } catch (err: any) {
      notify('error', err.message);
    }
  };

  return (
    <div className="space-y-5 text-[#e2e8f0]" id="schedule-settings-panel">
      {message && (
        <p className={`text-xs rounded-xl p-3 border ${message.type === 'ok' ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-300' : 'bg-red-950/30 border-red-900/50 text-red-300'}`}>
          {message.text}
        </p>
      )}

      {!restrictToBranchId && (
      <form onSubmit={saveRules} className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold flex items-center gap-2"><Clock className="w-4 h-4 text-[#c5a059]" /> Reglas de reserva</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Intervalo entre horarios</label>
            <select aria-label="Intervalo entre horarios"
              value={rules.slot_interval_minutes ?? ''}
              onChange={(e) => setRules({ ...rules, slot_interval_minutes: e.target.value ? Number(e.target.value) : null })}
              className={inputClass}
            >
              <option value="">Según la duración de cada servicio</option>
              {[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>Cada {m} minutos</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Margen entre citas</label>
            <select aria-label="Margen entre citas" value={rules.buffer_minutes} onChange={(e) => setRules({ ...rules, buffer_minutes: Number(e.target.value) })} className={inputClass} id="buffer-minutes-select">
              {[0, 5, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m === 0 ? 'Sin margen' : `${m} minutos tras cada cita`}</option>)}
            </select>
            <p className="text-micro text-[#e2e8f0]/70">Tiempo para limpiar y preparar: el profesional vuelve a estar disponible al terminar el servicio más este margen.</p>
          </div>
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Anticipación mínima para reservar</label>
            <select aria-label="Anticipación mínima para reservar" value={rules.min_advance_minutes} onChange={(e) => setRules({ ...rules, min_advance_minutes: Number(e.target.value) })} className={inputClass}>
              {[0, 30, 60, 120, 240, 720, 1440].map((m) => (
                <option key={m} value={m}>{m === 0 ? 'Sin anticipación' : m < 60 ? `${m} minutos` : m < 1440 ? `${m / 60} horas` : '1 día'}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">Reservas con hasta (días de anticipación)</label>
            <input aria-label="Reservas con hasta (días de anticipación)" type="number" min={1} max={365} value={rules.max_advance_days} onChange={(e) => setRules({ ...rules, max_advance_days: Number(e.target.value) })} className={inputClass} />
          </div>
          <div className="space-y-1.5">
            <label className="block text-micro font-bold uppercase text-[#e2e8f0]/70">El cliente puede cancelar hasta (horas antes)</label>
            <input aria-label="El cliente puede cancelar hasta (horas antes)" type="number" min={0} max={168} value={rules.cancellation_hours} onChange={(e) => setRules({ ...rules, cancellation_hours: Number(e.target.value) })} className={inputClass} />
          </div>
        </div>
        <label className="flex items-center gap-2 text-xs text-[#e2e8f0]/80">
          <input type="checkbox" checked={rules.auto_confirm} onChange={(e) => setRules({ ...rules, auto_confirm: e.target.checked })} className="accent-[#c5a059] w-4 h-4" />
          Confirmar automáticamente las reservas (si lo desactivas, quedan "pendientes" hasta que las apruebes)
        </label>
        <div className="flex justify-end">
          <button type="submit" disabled={saving} className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5">
            <Save className="w-3.5 h-3.5" /> {saving ? 'Guardando…' : 'Guardar reglas'}
          </button>
        </div>
      </form>
      )}

      <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold flex items-center gap-2"><CalendarOff className="w-4 h-4 text-[#c5a059]" /> Feriados y días cerrados</h3>
        <form onSubmit={addClosure} className={`grid grid-cols-1 gap-2 ${multiBranch ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
          <input type="date" required value={newClosure.closure_date} onChange={(e) => setNewClosure({ ...newClosure, closure_date: e.target.value })} className={inputClass} aria-label="Fecha" />
          {multiBranch && (
            <select value={newClosure.branch_id} onChange={(e) => setNewClosure({ ...newClosure, branch_id: e.target.value })} className={inputClass} aria-label="Sucursal" disabled={!!restrictToBranchId}>
              {!restrictToBranchId && <option value="">Todas las sucursales</option>}
              {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
          <select value={newClosure.professional_id} onChange={(e) => setNewClosure({ ...newClosure, professional_id: e.target.value })} className={inputClass} aria-label="Aplica a">
            <option value="">Todo el equipo</option>
            {professionals.map((p) => <option key={p.id} value={p.id}>Solo {p.name}</option>)}
          </select>
          <input value={newClosure.reason} onChange={(e) => setNewClosure({ ...newClosure, reason: e.target.value })} placeholder="Motivo (opcional)" aria-label="Motivo (opcional)" className={inputClass} />
          <button type="submit" className="bg-[#c5a059]/10 border border-[#c5a059]/40 text-[#c5a059] hover:bg-[#c5a059] hover:text-[#0f1115] font-bold text-xs rounded-lg py-2.5">Agregar día cerrado</button>
        </form>
        {loading ? (
          <Loader2 className="w-5 h-5 text-[#c5a059] animate-spin" />
        ) : (
          <ul className="divide-y divide-[#2d333b]">
            {closures.map((c) => (
              <li key={c.id} className="py-2 flex items-center justify-between text-xs">
                <span>
                  <strong className="capitalize">{formatDateLong(c.closure_date)}</strong>
                  <span className="text-[#e2e8f0]/70"> · {multiBranch ? `${c.branch_id ? branchName(c.branch_id) || 'Sucursal' : 'Todas las sucursales'} · ` : ''}{c.professional_id ? professionals.find((p) => p.id === c.professional_id)?.name || 'Profesional' : 'Todo el equipo'}{c.reason ? ` · ${c.reason}` : ''}</span>
                </span>
                <button onClick={() => removeClosure(c.id)} className="text-red-300 hover:text-red-200 p-1" aria-label="Eliminar"><Trash2 className="w-3.5 h-3.5" /></button>
              </li>
            ))}
            {closures.length === 0 && <li className="py-2 text-xs text-[#e2e8f0]/70">No hay días cerrados próximos.</li>}
          </ul>
        )}
      </section>

      {!restrictToBranchId && (
      <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-bold flex items-center gap-2"><Users className="w-4 h-4 text-[#c5a059]" /> Equipo con acceso al panel</h3>
        {canManageTeam && (
          <form onSubmit={addMember} className={`grid grid-cols-1 gap-2 ${memberRole === 'branch_admin' ? 'md:grid-cols-5' : 'md:grid-cols-4'}`}>
            <input type="email" required value={memberEmail} onChange={(e) => setMemberEmail(e.target.value)} placeholder="correo@de-la-persona.com" aria-label="correo@de-la-persona.com" className={`${inputClass} md:col-span-2`} />
            <select aria-label="Rol de la persona" value={memberRole} onChange={(e) => setMemberRole(e.target.value as 'admin' | 'branch_admin' | 'professional')} className={inputClass}>
              <option value="admin">Administrador</option>
              {multiBranch && <option value="branch_admin">Admin. de sucursal</option>}
              <option value="professional">Profesional</option>
            </select>
            {memberRole === 'branch_admin' && (
              <select required value={memberBranch} onChange={(e) => setMemberBranch(e.target.value)} className={inputClass} aria-label="Sucursal que administra">
                <option value="">Elige la sucursal</option>
                {activeBranches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            )}
            <button type="submit" className="bg-[#c5a059]/10 border border-[#c5a059]/40 text-[#c5a059] hover:bg-[#c5a059] hover:text-[#0f1115] font-bold text-xs rounded-lg py-2.5 flex items-center justify-center gap-1.5">
              <UserPlus className="w-3.5 h-3.5" /> Agregar
            </button>
          </form>
        )}
        <ul className="divide-y divide-[#2d333b]">
          {members.map((m) => (
            <li key={m.user_id} className="py-2 flex items-center justify-between text-xs">
              <span>
                <strong>{m.full_name || m.email}</strong>
                <span className="text-[#e2e8f0]/70"> · {m.email} · {ROLE_LABELS[m.role]}{m.role === 'branch_admin' && m.branch_id ? ` · ${branchName(m.branch_id) || ''}` : ''}</span>
              </span>
              {canManageTeam && m.role !== 'owner' && (
                <button onClick={() => removeMember(m)} className="text-red-300 hover:text-red-200 p-1" aria-label="Quitar"><Trash2 className="w-3.5 h-3.5" /></button>
              )}
            </li>
          ))}
          {members.length === 0 && !loading && <li className="py-2 text-xs text-[#e2e8f0]/70">Aún no hay miembros.</li>}
        </ul>
      </section>
      )}
    </div>
  );
}
