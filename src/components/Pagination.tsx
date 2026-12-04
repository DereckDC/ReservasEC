import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

/** Tarjetas por página: 6 en pantallas medianas/grandes, 4 en teléfono. */
export function usePageSize(desktop = 6, mobile = 4) {
  const query = '(min-width: 768px)';
  const get = () => (typeof window !== 'undefined' && window.matchMedia(query).matches ? desktop : mobile);
  const [size, setSize] = useState(get);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setSize(mql.matches ? desktop : mobile);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [desktop, mobile]);
  return size;
}

/**
 * Paginación de una lista. Vuelve a la página 1 cuando cambian los filtros (resetKey)
 * y ajusta la página si el total se reduce o cambia el tamaño de página.
 */
export function usePagination<T>(items: T[], pageSize: number, resetKey?: unknown) {
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  useEffect(() => setPage(1), [resetKey]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const current = Math.min(page, totalPages);
  const start = (current - 1) * pageSize;
  return { page: current, setPage, totalPages, pageItems: items.slice(start, start + pageSize), start, total: items.length };
}

interface PaginationProps {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
  start: number;
  shown: number;
  total: number;
  noun: string;
  /** Elemento al que se desplaza la vista al cambiar de página */
  scrollTargetId?: string;
  id?: string;
}

export default function Pagination({ page, totalPages, onChange, start, shown, total, noun, scrollTargetId, id }: PaginationProps) {
  if (totalPages <= 1) return null;

  const go = (p: number) => {
    onChange(p);
    if (scrollTargetId) {
      const el = document.getElementById(scrollTargetId);
      if (el) {
        const header = document.getElementById('main-header')?.offsetHeight ?? 0;
        const top = el.getBoundingClientRect().top + window.scrollY - header - 72;
        if (top < window.scrollY) window.scrollTo({ top, behavior: 'smooth' });
      }
    }
  };

  // Números visibles: primera, última, actual ± 1 (con "…" en los saltos)
  const pages: (number | '…')[] = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) pages.push(p);
    else if (pages[pages.length - 1] !== '…') pages.push('…');
  }

  const btn = 'min-w-9 h-9 px-2 rounded-lg border text-xs font-bold transition-colors disabled:opacity-30 disabled:cursor-not-allowed';

  return (
    <nav className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2" aria-label={`Páginas de ${noun}`} id={id}>
      <span className="text-[11px] text-[#e2e8f0]/50">
        Mostrando {start + 1}–{start + shown} de {total} {noun}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" onClick={() => go(page - 1)} disabled={page === 1} aria-label="Página anterior"
          className={`${btn} bg-[#0f1115] border-[#2d333b] text-[#e2e8f0] hover:border-[#c5a059]/50 inline-flex items-center justify-center`}>
          <ChevronLeft className="w-4 h-4" />
        </button>
        {pages.map((p, i) =>
          p === '…' ? (
            <span key={`gap-${i}`} className="px-1 text-xs text-[#e2e8f0]/40">…</span>
          ) : (
            <button key={p} type="button" onClick={() => go(p)} aria-label={`Página ${p}`} aria-current={p === page ? 'page' : undefined}
              className={`${btn} ${p === page ? 'bg-[#c5a059] border-[#c5a059] text-[#0f1115]' : 'bg-[#0f1115] border-[#2d333b] text-[#e2e8f0] hover:border-[#c5a059]/50'}`}>
              {p}
            </button>
          )
        )}
        <button type="button" onClick={() => go(page + 1)} disabled={page === totalPages} aria-label="Página siguiente"
          className={`${btn} bg-[#0f1115] border-[#2d333b] text-[#e2e8f0] hover:border-[#c5a059]/50 inline-flex items-center justify-center`}>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </nav>
  );
}
