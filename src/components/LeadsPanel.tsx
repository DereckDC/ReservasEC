import React, { useEffect, useState } from 'react';
import { Inbox, Loader2, MessageCircle, RefreshCw } from 'lucide-react';
import { showNotice } from '../lib/dialogs';
import { db } from '../lib/db';
import { Lead } from '../types';

const STATUS_OPTIONS: { value: Lead['status']; label: string }[] = [
  { value: 'new', label: 'Nuevo' },
  { value: 'contacted', label: 'Contactado' },
  { value: 'won', label: 'Cliente ganado' },
  { value: 'lost', label: 'Descartado' },
];

const whatsappUrl = (phone: string) => {
  const digits = phone.replace(/\D/g, '');
  const intl = digits.startsWith('0') ? `593${digits.slice(1)}` : digits;
  return `https://wa.me/${intl}?text=${encodeURIComponent('Hola, te escribimos de ReservasEC por tu solicitud de demostración.')}`;
};

/** Bandeja de interesados que llegan desde la landing /negocios (solo súper admin). */
export default function LeadsPanel() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Lead['status'] | 'all'>('all');

  const load = async () => {
    setLoading(true);
    setLeads(await db.getLeads());
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const changeStatus = async (lead: Lead, status: Lead['status']) => {
    setLeads((prev) => prev.map((l) => (l.id === lead.id ? { ...l, status } : l)));
    try {
      await db.updateLeadStatus(lead.id, status);
    } catch (err: any) {
      showNotice(err.message, 'error');
      load();
    }
  };

  const visible = filter === 'all' ? leads : leads.filter((l) => l.status === filter);
  const counts = STATUS_OPTIONS.map((s) => ({ ...s, count: leads.filter((l) => l.status === s.value).length }));

  return (
    <div className="space-y-4 text-[#e2e8f0]" id="leads-panel">
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="font-display italic font-bold text-base text-[#c5a059] flex items-center gap-2"><Inbox className="w-4 h-4" /> Leads de negocios</h3>
          <p className="text-xs text-[#e2e8f0]/70 mt-0.5">Dueños de locales que pidieron una demostración desde la landing.</p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <button onClick={() => setFilter('all')} className={`text-micro font-bold px-3 py-1.5 rounded-full border ${filter === 'all' ? 'bg-[#c5a059] text-[#0f1115] border-[#c5a059]' : 'border-[#2d333b] text-[#e2e8f0]/70'}`}>
            Todos ({leads.length})
          </button>
          {counts.map((s) => (
            <button key={s.value} onClick={() => setFilter(s.value)} className={`text-micro font-bold px-3 py-1.5 rounded-full border ${filter === s.value ? 'bg-[#c5a059] text-[#0f1115] border-[#c5a059]' : 'border-[#2d333b] text-[#e2e8f0]/70'}`}>
              {s.label} ({s.count})
            </button>
          ))}
          <button onClick={load} className="p-2 rounded-lg border border-[#2d333b] text-[#e2e8f0]/70 hover:text-[#c5a059]" title="Actualizar">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {loading && leads.length === 0 ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 text-[#c5a059] animate-spin" /></div>
      ) : visible.length === 0 ? (
        <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-10 text-center text-sm text-[#e2e8f0]/70">Aún no hay leads en esta categoría.</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {visible.map((lead) => (
            <article key={lead.id} className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-4 space-y-2">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="font-bold text-sm truncate">{lead.business_name}</h4>
                  <p className="text-xs text-[#e2e8f0]/70 truncate">
                    {lead.contact_name} · {lead.category || 'Sin categoría'}{lead.city ? ` · ${lead.city}` : ''}
                  </p>
                </div>
                <select
                  value={lead.status}
                  onChange={(e) => changeStatus(lead, e.target.value as Lead['status'])}
                  className="text-micro bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg px-2 py-1"
                  aria-label="Estado del lead"
                >
                  {STATUS_OPTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </div>
              {lead.message && <p className="text-xs text-[#e2e8f0]/70 bg-[#0f1115] border border-[#2d333b] rounded-lg p-2.5 break-words">{lead.message}</p>}
              <div className="flex flex-wrap items-center gap-3 text-micro">
                <a href={`mailto:${lead.email}`} className="text-[#c5a059] hover:underline">{lead.email}</a>
                {lead.phone && (
                  <a href={whatsappUrl(lead.phone)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-emerald-300 hover:underline">
                    <MessageCircle className="w-3 h-3" /> {lead.phone}
                  </a>
                )}
                <span className="ml-auto text-[#e2e8f0]/70 font-mono">{new Date(lead.created_at).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' })}</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
