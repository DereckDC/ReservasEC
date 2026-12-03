import React, { useEffect, useMemo, useState } from 'react';
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { ArrowDownRight, ArrowUpRight, Download, Loader2, Minus, RefreshCw } from 'lucide-react';
import { db } from '../lib/db';
import { addDays, money, percentChange, statusLabel, toLocalDateString } from '../lib/format';
import { BusinessMetrics, Professional, Service } from '../types';

interface AnalyticsDashboardProps {
  businessId: string;
  /** Sucursal a analizar (vacío = todas) */
  branchId?: string;
  /** Mostrar la comparativa entre sucursales */
  showBranchBreakdown?: boolean;
  services: Service[];
  professionals: Professional[];
}

// Una sola tinta por gráfico (series únicas): el dorado de la marca sobre superficie oscura (contraste ≥ 3:1)
const INK = '#c5a059';
const GRID = '#2d333b';
const AXIS = 'rgba(226,232,240,0.45)';
const WEEKDAYS = ['', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

type Preset = '7d' | '30d' | '90d' | 'month' | 'custom';

const tooltipStyle = {
  backgroundColor: '#0f1115',
  border: '1px solid #2d333b',
  borderRadius: 8,
  fontSize: 12,
  color: '#e2e8f0',
};

function rangeFor(preset: Preset): { from: string; to: string } {
  const today = new Date();
  if (preset === 'month') {
    return { from: toLocalDateString(new Date(today.getFullYear(), today.getMonth(), 1)), to: toLocalDateString(today) };
  }
  const days = preset === '7d' ? 6 : preset === '90d' ? 89 : 29;
  return { from: toLocalDateString(addDays(today, -days)), to: toLocalDateString(today) };
}

function Delta({ current, previous, invert = false }: { current: number; previous: number; invert?: boolean }) {
  const change = percentChange(current, previous);
  if (change === null) return <span className="text-[10px] text-[#e2e8f0]/40">sin periodo previo</span>;
  if (Math.abs(change) < 0.5) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[10px] text-[#e2e8f0]/50">
        <Minus className="w-3 h-3" /> igual que antes
      </span>
    );
  }
  const good = invert ? change < 0 : change > 0;
  const Icon = change > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ${good ? 'text-emerald-400' : 'text-red-400'}`}>
      <Icon className="w-3 h-3" aria-hidden />
      {change > 0 ? '+' : ''}{change.toFixed(0)}% vs periodo anterior
    </span>
  );
}

function Kpi({ label, value, hint, children }: { label: string; value: string; hint?: string; children?: React.ReactNode }) {
  return (
    <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-4 space-y-1">
      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#e2e8f0]/50">{label}</span>
      <span className="block font-mono font-bold text-xl text-[#e2e8f0]">{value}</span>
      {children}
      {hint && <span className="block text-[10px] text-[#e2e8f0]/40">{hint}</span>}
    </div>
  );
}

function Panel({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-4 sm:p-5">
      <h3 className="text-sm font-bold text-[#e2e8f0]">{title}</h3>
      {subtitle && <p className="text-[11px] text-[#e2e8f0]/50 mt-0.5">{subtitle}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AnalyticsDashboard({ businessId, branchId, showBranchBreakdown, services, professionals }: AnalyticsDashboardProps) {
  const [preset, setPreset] = useState<Preset>('30d');
  const [range, setRange] = useState(rangeFor('30d'));
  const [professionalId, setProfessionalId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [metrics, setMetrics] = useState<BusinessMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    if (!businessId) return;
    try {
      setLoading(true);
      setError(null);
      const data = await db.getBusinessMetrics(businessId, range.from, range.to, {
        professionalId: professionalId || undefined,
        serviceId: serviceId || undefined,
        branchId: branchId || undefined,
      });
      setMetrics(data);
    } catch (err: any) {
      setError(err.message || 'No se pudieron cargar las métricas');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [businessId, branchId, range.from, range.to, professionalId, serviceId]);

  const applyPreset = (p: Preset) => {
    setPreset(p);
    if (p !== 'custom') setRange(rangeFor(p));
  };

  const derived = useMemo(() => {
    if (!metrics) return null;
    const c = metrics.current;
    const p = metrics.previous;
    const closed = c.attended + c.no_show;
    const closedPrev = p.attended + p.no_show;
    return {
      attendanceRate: closed ? (c.attended / closed) * 100 : null,
      attendanceRatePrev: closedPrev ? (p.attended / closedPrev) * 100 : null,
      cancelRate: c.total ? (c.cancelled / c.total) * 100 : 0,
      cancelRatePrev: p.total ? (p.cancelled / p.total) * 100 : 0,
      occupancy: c.capacity_minutes ? ((c.booked_minutes || 0) / c.capacity_minutes) * 100 : null,
      avgTicket: c.attended ? c.revenue_attended / c.attended : 0,
      avgTicketPrev: p.attended ? p.revenue_attended / p.attended : 0,
      daily: metrics.daily.map((d) => ({ ...d, label: d.date.slice(5).split('-').reverse().join('/') })),
      byHour: metrics.by_hour.map((h) => ({ ...h, label: `${String(h.hour).padStart(2, '0')}:00` })),
      byWeekday: metrics.by_weekday.map((w) => ({ ...w, label: WEEKDAYS[w.weekday] })),
      maxStatus: Math.max(1, ...metrics.by_status.map((s) => s.count)),
    };
  }, [metrics]);

  const exportCsv = () => {
    if (!metrics) return;
    downloadCsv(`metricas_${range.from}_${range.to}.csv`, [
      ['Fecha', 'Citas', 'Atendidas', 'Canceladas', 'Ingresos atendidos'],
      ...metrics.daily.map((d) => [d.date, d.appointments, d.attended, d.cancelled, d.revenue]),
      [],
      ...((metrics.by_branch || []).length
        ? [['Sucursal', 'Citas', 'Atendidas', 'Ingresos'], ...(metrics.by_branch || []).map((b) => [b.name, b.count, b.attended, b.revenue]), []]
        : []),
      ['Servicio', 'Citas', 'Atendidas', 'Ingresos'],
      ...metrics.by_service.map((s) => [s.name, s.count, s.attended, s.revenue]),
      [],
      ['Profesional', 'Citas', 'Atendidas', 'No asistió', 'Ingresos', 'Horas reservadas'],
      ...metrics.by_professional.map((p) => [p.name, p.count, p.attended, p.no_show, p.revenue, (p.booked_minutes / 60).toFixed(1)]),
    ]);
  };

  const selectClass =
    'text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg px-2.5 py-2 focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

  return (
    <div className="space-y-5" id="analytics-dashboard">
      {/* Filtros: una sola fila sobre los gráficos */}
      <div className="flex flex-wrap items-center gap-2 bg-[#1c2128] border border-[#2d333b] rounded-xl p-3">
        <div className="flex rounded-lg border border-[#2d333b] overflow-hidden" role="group" aria-label="Rango de fechas">
          {([
            ['7d', '7 días'],
            ['30d', '30 días'],
            ['90d', '90 días'],
            ['month', 'Este mes'],
            ['custom', 'Personalizado'],
          ] as [Preset, string][]).map(([key, label]) => (
            <button
              key={key}
              onClick={() => applyPreset(key)}
              className={`px-3 py-2 text-xs font-semibold transition-colors ${
                preset === key ? 'bg-[#c5a059] text-[#0f1115]' : 'bg-[#0f1115] text-[#e2e8f0]/70 hover:text-[#c5a059]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <>
            <input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} className={selectClass} aria-label="Desde" />
            <input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} className={selectClass} aria-label="Hasta" />
          </>
        )}
        <select value={professionalId} onChange={(e) => setProfessionalId(e.target.value)} className={selectClass} aria-label="Profesional">
          <option value="">Todos los profesionales</option>
          {professionals.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={selectClass} aria-label="Servicio">
          <option value="">Todos los servicios</option>
          {services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <div className="ml-auto flex gap-2">
          <button onClick={load} className="p-2 rounded-lg border border-[#2d333b] text-[#e2e8f0]/70 hover:text-[#c5a059]" title="Actualizar">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button onClick={exportCsv} disabled={!metrics} className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#2d333b] text-xs font-semibold text-[#e2e8f0]/80 hover:text-[#c5a059]">
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
        </div>
      </div>

      {error && <p className="text-xs text-red-300 bg-red-950/30 border border-red-900/50 rounded-xl p-3">{error}</p>}
      {loading && !metrics && (
        <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-[#c5a059] animate-spin" /></div>
      )}

      {metrics && derived && (
        <>
          {/* KPIs con comparación contra el periodo anterior de igual duración */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi label="Ingresos (atendidas)" value={money(metrics.current.revenue_attended)}>
              <Delta current={metrics.current.revenue_attended} previous={metrics.previous.revenue_attended} />
            </Kpi>
            <Kpi label="Cobrado en línea" value={money(metrics.current.revenue_collected)} hint="Pagos aprobados por PayPhone">
              <Delta current={metrics.current.revenue_collected} previous={metrics.previous.revenue_collected} />
            </Kpi>
            <Kpi label="Citas" value={String(metrics.current.total)} hint={`${metrics.current.upcoming ?? 0} por atender · ${metrics.current.online ?? 0} online`}>
              <Delta current={metrics.current.total} previous={metrics.previous.total} />
            </Kpi>
            <Kpi label="Ticket promedio" value={money(derived.avgTicket)}>
              <Delta current={derived.avgTicket} previous={derived.avgTicketPrev} />
            </Kpi>
            <Kpi
              label="Asistencia"
              value={derived.attendanceRate === null ? '—' : `${derived.attendanceRate.toFixed(0)}%`}
              hint={`${metrics.current.no_show} no asistieron`}
            >
              {derived.attendanceRate !== null && derived.attendanceRatePrev !== null && (
                <Delta current={derived.attendanceRate} previous={derived.attendanceRatePrev} />
              )}
            </Kpi>
            <Kpi label="Cancelaciones" value={`${derived.cancelRate.toFixed(0)}%`} hint={`${metrics.current.cancelled} citas canceladas`}>
              <Delta current={derived.cancelRate} previous={derived.cancelRatePrev} invert />
            </Kpi>
            <Kpi
              label="Ocupación de agenda"
              value={derived.occupancy === null ? '—' : `${derived.occupancy.toFixed(0)}%`}
              hint={`${((metrics.current.booked_minutes || 0) / 60).toFixed(1)} h reservadas de ${((metrics.current.capacity_minutes || 0) / 60).toFixed(0)} h disponibles`}
            />
            <Kpi
              label="Clientes"
              value={String(metrics.current.unique_clients)}
              hint={`${metrics.current.new_clients ?? 0} nuevos · ${Math.max(0, metrics.current.unique_clients - (metrics.current.new_clients ?? 0))} recurrentes`}
            >
              <Delta current={metrics.current.unique_clients} previous={metrics.previous.unique_clients} />
            </Kpi>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel title="Citas por día" subtitle="Excluye canceladas">
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={derived.daily} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <defs>
                      <linearGradient id="gradAppointments" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={INK} stopOpacity={0.35} />
                        <stop offset="100%" stopColor={INK} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: AXIS, strokeDasharray: '3 3' }} formatter={(v: number) => [v, 'Citas']} />
                    <Area type="monotone" dataKey="appointments" stroke={INK} strokeWidth={2} fill="url(#gradAppointments)" activeDot={{ r: 4 }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Ingresos por día" subtitle="Citas atendidas, precio al momento de reservar">
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={derived.daily} margin={{ top: 8, right: 8, left: -10, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} minTickGap={24} />
                    <YAxis tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={(v) => `$${v}`} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.04)' }} formatter={(v: number) => [money(v), 'Ingresos']} />
                    <Bar dataKey="revenue" fill={INK} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            {showBranchBreakdown && (metrics.by_branch || []).length > 0 && (
              <Panel title="Rendimiento por sucursal" subtitle="Citas (sin canceladas) e ingresos de citas atendidas">
                <ul className="space-y-2.5">
                  {(metrics.by_branch || []).map((b) => {
                    const max = Math.max(1, ...(metrics.by_branch || []).map((x) => x.count));
                    return (
                      <li key={b.id} className="text-xs">
                        <div className="flex justify-between gap-2 text-[#e2e8f0]/80">
                          <span className="truncate">{b.name}</span>
                          <span className="font-mono shrink-0">{b.count} citas · {money(b.revenue)}</span>
                        </div>
                        <div className="mt-1 h-2 bg-[#0f1115] rounded-full overflow-hidden">
                          <div className="h-full rounded-full" style={{ width: `${(b.count / max) * 100}%`, background: INK }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            )}

            <Panel title="Servicios más reservados">
              {metrics.by_service.length === 0 ? (
                <p className="text-xs text-[#e2e8f0]/40">Sin citas en el periodo.</p>
              ) : (
                <ul className="space-y-2.5">
                  {metrics.by_service.slice(0, 8).map((s) => {
                    const max = metrics.by_service[0].count || 1;
                    return (
                      <li key={s.id} className="text-xs">
                        <div className="flex justify-between gap-2 text-[#e2e8f0]/80">
                          <span className="truncate">{s.name}</span>
                          <span className="font-mono shrink-0">{s.count} citas · {money(s.revenue)}</span>
                        </div>
                        <div className="mt-1 h-2 bg-[#0f1115] rounded-full overflow-hidden">
                          <div className="h-full rounded-full" style={{ width: `${(s.count / max) * 100}%`, background: INK }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="Estado de las citas">
              <ul className="space-y-2.5">
                {metrics.by_status.map((s) => (
                  <li key={s.status} className="text-xs">
                    <div className="flex justify-between text-[#e2e8f0]/80">
                      <span>{statusLabel(s.status)}</span>
                      <span className="font-mono">{s.count}</span>
                    </div>
                    <div className="mt-1 h-2 bg-[#0f1115] rounded-full overflow-hidden">
                      <div className="h-full rounded-full bg-[#e2e8f0]/40" style={{ width: `${(s.count / derived.maxStatus) * 100}%` }} />
                    </div>
                  </li>
                ))}
                {metrics.by_status.length === 0 && <p className="text-xs text-[#e2e8f0]/40">Sin citas en el periodo.</p>}
              </ul>
            </Panel>

            <Panel title="Horas más solicitadas" subtitle="Ayuda a decidir horarios y personal">
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={derived.byHour} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.04)' }} formatter={(v: number) => [v, 'Citas']} />
                    <Bar dataKey="count" fill={INK} radius={[4, 4, 0, 0]} maxBarSize={24} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Días con más demanda">
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={derived.byWeekday} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid stroke={GRID} strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} tick={{ fill: AXIS, fontSize: 10 }} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'rgba(255,255,255,0.04)' }} formatter={(v: number) => [v, 'Citas']} />
                    <Bar dataKey="count" fill={INK} radius={[4, 4, 0, 0]} maxBarSize={32} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>
          </div>

          <Panel title="Rendimiento por profesional">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="text-[10px] uppercase tracking-wider text-[#e2e8f0]/50">
                  <tr>
                    <th className="py-2 pr-4 font-semibold">Profesional</th>
                    <th className="py-2 pr-4 font-semibold text-right">Citas</th>
                    <th className="py-2 pr-4 font-semibold text-right">Atendidas</th>
                    <th className="py-2 pr-4 font-semibold text-right">No asistió</th>
                    <th className="py-2 pr-4 font-semibold text-right">Horas reservadas</th>
                    <th className="py-2 font-semibold text-right">Ingresos</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2d333b] text-[#e2e8f0]/85">
                  {metrics.by_professional.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-4">{p.name}</td>
                      <td className="py-2 pr-4 text-right font-mono">{p.count}</td>
                      <td className="py-2 pr-4 text-right font-mono">{p.attended}</td>
                      <td className="py-2 pr-4 text-right font-mono">{p.no_show}</td>
                      <td className="py-2 pr-4 text-right font-mono">{(p.booked_minutes / 60).toFixed(1)}</td>
                      <td className="py-2 text-right font-mono">{money(p.revenue)}</td>
                    </tr>
                  ))}
                  {metrics.by_professional.length === 0 && (
                    <tr><td colSpan={6} className="py-3 text-[#e2e8f0]/40">Sin citas en el periodo.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {metrics.rating?.count > 0 && (
              <p className="mt-3 text-[11px] text-[#e2e8f0]/60">
                Calificación promedio del periodo: <strong className="text-[#c5a059]">{Number(metrics.rating.average).toFixed(1)} / 5</strong> ({metrics.rating.count} reseñas)
              </p>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
