import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Texto o contenido explicativo (avisos, condiciones). */
  children?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  /** Muestra un campo de texto opcional (por ejemplo, el motivo de la cancelación). */
  inputLabel?: string;
  inputPlaceholder?: string;
  busy?: boolean;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

/** Diálogo de confirmación propio: reemplaza confirm()/prompt(), que algunos navegadores bloquean. */
export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = 'Confirmar',
  cancelLabel = 'Volver',
  tone = 'primary',
  inputLabel,
  inputPlaceholder,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [value, setValue] = useState('');

  useEffect(() => {
    if (open) setValue('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmClass =
    tone === 'danger'
      ? 'bg-red-500 hover:bg-red-600 text-white'
      : 'bg-[#c5a059] hover:bg-[#b08d4a] text-[#0f1115]';

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/70" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
      <div className="w-full max-w-md bg-[#1c2128] border border-[#2d333b] rounded-2xl shadow-2xl p-5 space-y-4 text-[#e2e8f0]">
        <h3 id="confirm-dialog-title" className="text-sm font-bold flex items-center gap-2">
          {tone === 'danger' && <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />}
          {title}
        </h3>
        {children && <div className="text-xs text-[#e2e8f0]/75 leading-relaxed space-y-2">{children}</div>}
        {inputLabel && (
          <label className="block space-y-1.5">
            <span className="block text-[10px] font-bold uppercase text-[#e2e8f0]/60">{inputLabel}</span>
            <input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={inputPlaceholder}
              maxLength={300}
              className="w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none"
              autoFocus
            />
          </label>
        )}
        <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end pt-1">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2 rounded-lg border border-[#2d333b] text-xs font-bold hover:bg-white/5 disabled:opacity-60"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={() => onConfirm(value)}
            disabled={busy}
            className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60 ${confirmClass}`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
