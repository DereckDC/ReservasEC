import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface NoticeProps {
  children: React.ReactNode;
  className?: string;
}

/** Aviso con el mismo fondo de las tarjetas y un icono de alerta rojo a la derecha. */
export default function Notice({ children, className = '' }: NoticeProps) {
  return (
    <div
      role="alert"
      className={`bg-[#1c2128] border border-[#2d333b] rounded-xl p-4 text-xs text-[#e2e8f0]/80 leading-relaxed flex items-start justify-between gap-3 ${className}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <AlertTriangle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" aria-hidden="true" />
    </div>
  );
}
