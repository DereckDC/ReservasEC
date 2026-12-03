import React, { useEffect, useState } from 'react';
import { MapPin } from 'lucide-react';
import { Branch, ProfessionalSchedule } from '../types';

const DAYS = [
  { value: 1, label: 'Lun' },
  { value: 2, label: 'Mar' },
  { value: 3, label: 'Mié' },
  { value: 4, label: 'Jue' },
  { value: 5, label: 'Vie' },
  { value: 6, label: 'Sáb' },
  { value: 7, label: 'Dom' },
];

interface Block {
  branchId: string;
  enabled: boolean;
  days: number[];
  start: string;
  end: string;
  breakStart: string;
  breakEnd: string;
}

interface Props {
  branches: Branch[];
  /** Horario actual del profesional (todas las sucursales) */
  value: ProfessionalSchedule[];
  onChange: (rows: ProfessionalSchedule[]) => void;
  /** Sucursales que el usuario puede editar (admin de sucursal: solo la suya) */
  editableBranchIds?: string[];
}

function toBlocks(branches: Branch[], rows: ProfessionalSchedule[], singleBranch: boolean): Block[] {
  return branches.map((br) => {
    const mine = rows.filter((r) => r.branch_id === br.id);
    const first = mine[0];
    return {
      branchId: br.id,
      enabled: mine.length > 0 || (singleBranch && rows.length === 0),
      days: mine.length ? mine.map((r) => r.weekday).sort() : singleBranch ? [1, 2, 3, 4, 5] : [],
      start: first?.start_time || '09:00',
      end: first?.end_time || '18:00',
      breakStart: first?.break_start || '',
      breakEnd: first?.break_end || '',
    };
  });
}

function toRows(blocks: Block[]): ProfessionalSchedule[] {
  return blocks
    .filter((b) => b.enabled)
    .flatMap((b) =>
      b.days.map((weekday) => ({
        professional_id: '',
        branch_id: b.branchId,
        weekday,
        start_time: b.start,
        end_time: b.end,
        break_start: b.breakStart || null,
        break_end: b.breakEnd || null,
      })),
    );
}

/** Valida el horario antes de guardar. Devuelve un mensaje de error o null. */
export function validateSchedule(rows: ProfessionalSchedule[], branches: Branch[]): string | null {
  const name = (id: string) => branches.find((b) => b.id === id)?.name || 'la sucursal';
  for (const r of rows) {
    if (r.end_time <= r.start_time) return `En ${name(r.branch_id)} la hora de salida debe ser posterior a la de entrada.`;
    if ((r.break_start && !r.break_end) || (!r.break_start && r.break_end)) return `Completa el inicio y fin del descanso en ${name(r.branch_id)}.`;
    if (r.break_start && r.break_end) {
      if (r.break_end <= r.break_start) return `En ${name(r.branch_id)} el fin del descanso debe ser posterior a su inicio.`;
      if (r.break_start < r.start_time || r.break_end > r.end_time) return `En ${name(r.branch_id)} el descanso debe estar dentro de la jornada.`;
    }
  }
  const days = rows.map((r) => r.weekday);
  if (new Set(days).size !== days.length) return 'Un profesional solo puede atender en una sucursal por día.';
  return null;
}

const inputClass =
  'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2 focus:ring-2 focus:ring-[#c5a059] focus:outline-none disabled:opacity-40';

/**
 * Horario del profesional por sucursal. Puede trabajar en una sola sucursal o en varias,
 * con días y horas distintas en cada una (un día solo puede pertenecer a una sucursal).
 */
export default function ProfessionalScheduleEditor({ branches, value, onChange, editableBranchIds }: Props) {
  const single = branches.length <= 1;
  const [blocks, setBlocks] = useState<Block[]>(() => toBlocks(branches, value, single));

  useEffect(() => {
    setBlocks(toBlocks(branches, value, single));
    // Solo al cambiar de profesional o de sucursales
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches.map((b) => b.id).join(',')]);

  useEffect(() => {
    onChange(toRows(blocks));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks]);

  const update = (branchId: string, patch: Partial<Block>) =>
    setBlocks((prev) => prev.map((b) => (b.branchId === branchId ? { ...b, ...patch } : b)));

  const canEdit = (branchId: string) => !editableBranchIds || editableBranchIds.includes(branchId);

  if (branches.length === 0) {
    return <p className="text-xs text-amber-300">Primero crea una sucursal para asignar el horario.</p>;
  }

  return (
    <div className="space-y-3" id="professional-schedule-editor">
      <label className="block text-xs font-bold text-[#e2e8f0]/80 uppercase">
        {single ? 'Horario de atención' : 'Horario por sucursal'}
      </label>
      {!single && (
        <p className="text-[10px] text-[#e2e8f0]/50">
          Activa las sucursales donde atiende. Cada día de la semana solo puede asignarse a una sucursal.
        </p>
      )}
      {blocks.map((block) => {
        const branch = branches.find((b) => b.id === block.branchId)!;
        const editable = canEdit(block.branchId);
        const takenElsewhere = new Set(
          blocks.filter((b) => b.branchId !== block.branchId && b.enabled).flatMap((b) => b.days),
        );
        return (
          <div key={block.branchId} className={`rounded-xl border p-3 space-y-3 ${block.enabled ? 'border-[#c5a059]/40 bg-[#0f1115]' : 'border-[#2d333b]'}`}>
            {!single && (
              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <span className="flex items-center gap-1.5 text-xs font-bold text-[#e2e8f0]">
                  <MapPin className="w-3.5 h-3.5 text-[#c5a059]" /> {branch.name}
                </span>
                <span className="flex items-center gap-2 text-[11px] text-[#e2e8f0]/70">
                  Atiende aquí
                  <input
                    type="checkbox"
                    checked={block.enabled}
                    disabled={!editable}
                    onChange={(e) => update(block.branchId, { enabled: e.target.checked })}
                    className="accent-[#c5a059] w-4 h-4"
                  />
                </span>
              </label>
            )}
            {block.enabled && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {DAYS.map((day) => {
                    const selected = block.days.includes(day.value);
                    const taken = takenElsewhere.has(day.value);
                    return (
                      <button
                        type="button"
                        key={day.value}
                        disabled={!editable || (taken && !selected)}
                        title={taken && !selected ? 'Ya asignado a otra sucursal' : undefined}
                        onClick={() =>
                          update(block.branchId, {
                            days: selected ? block.days.filter((d) => d !== day.value) : [...block.days, day.value].sort(),
                          })
                        }
                        className={`text-[10px] font-semibold py-1.5 px-2.5 rounded-full border transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
                          selected
                            ? 'bg-[#c5a059] border-[#c5a059] text-[#0f1115]'
                            : 'bg-[#0f1115] border-[#2d333b] text-[#e2e8f0]/60 hover:bg-white/5'
                        }`}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="block text-[10px] text-[#e2e8f0]/50">Entrada</span>
                    <input type="time" value={block.start} disabled={!editable} onChange={(e) => update(block.branchId, { start: e.target.value })} className={inputClass} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10px] text-[#e2e8f0]/50">Salida</span>
                    <input type="time" value={block.end} disabled={!editable} onChange={(e) => update(block.branchId, { end: e.target.value })} className={inputClass} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10px] text-[#e2e8f0]/50">Descanso desde</span>
                    <input type="time" value={block.breakStart} disabled={!editable} onChange={(e) => update(block.branchId, { breakStart: e.target.value })} className={inputClass} />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[10px] text-[#e2e8f0]/50">Descanso hasta</span>
                    <input type="time" value={block.breakEnd} disabled={!editable} onChange={(e) => update(block.branchId, { breakEnd: e.target.value })} className={inputClass} />
                  </label>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
