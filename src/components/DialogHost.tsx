import React, { useSyncExternalStore } from 'react';
import { AlertTriangle, CheckCircle, Info, X } from 'lucide-react';
import { answerConfirm, dismissNotice, getDialogState, subscribeDialogs } from '../lib/dialogs';
import ConfirmDialog from './ConfirmDialog';

const TONES = {
  success: { Icon: CheckCircle, className: 'border-emerald-500/50', icon: 'text-emerald-400' },
  error: { Icon: AlertTriangle, className: 'border-red-500/60', icon: 'text-red-400' },
  info: { Icon: Info, className: 'border-[#c5a059]/60', icon: 'text-[#c5a059]' },
};

export default function DialogHost() {
  const { notices, confirm } = useSyncExternalStore(subscribeDialogs, getDialogState);
  return (
    <>
      <div className="fixed z-[10000] inset-x-4 bottom-4 sm:left-auto sm:right-6 sm:w-96 space-y-2 pointer-events-none" aria-live="polite">
        {notices.map(({ id, text, tone }) => {
          const { Icon, className, icon } = TONES[tone];
          return (
            <div
              key={id}
              role={tone === 'error' ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 bg-[#1c2128] text-[#e2e8f0] border ${className} rounded-xl shadow-2xl p-4 text-sm leading-relaxed`}
            >
              <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${icon}`} aria-hidden="true" />
              <p className="flex-1 min-w-0 break-words">{text}</p>
              <button type="button" onClick={() => dismissNotice(id)} aria-label="Cerrar aviso" className="p-1 -m-1 rounded text-[#e2e8f0]/70 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title || ''}
        tone={confirm?.tone}
        confirmLabel={confirm?.confirmLabel}
        cancelLabel={confirm?.cancelLabel}
        onConfirm={() => answerConfirm(true)}
        onCancel={() => answerConfirm(false)}
      >
        {confirm?.message && <p>{confirm.message}</p>}
      </ConfirmDialog>
    </>
  );
}
