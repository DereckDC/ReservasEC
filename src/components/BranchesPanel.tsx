import React, { useEffect, useState, Suspense, lazy } from 'react';
import { Building2, Edit2, Loader2, LocateFixed, MapPin, Plus, Power, Search, Star, Trash2, X } from 'lucide-react';
import { branchPoint, LatLng, parseCoordinates } from '../lib/geo';

const BranchMap = lazy(() => import('./BranchMap'));
import { db } from '../lib/db';
import Notice from './Notice';
import { money, slugify } from '../lib/format';
import { askConfirm } from '../lib/dialogs';
import { ENTERPRISE_NOTE, PLAN_NAMES, WHATSAPP_SALES } from '../content/landing';
import { Branch, BranchService, Business, PlanLimits, Service } from '../types';

interface BranchesPanelProps {
  business: Business;
  services: Service[];
  onChanged: () => void;
}

type BranchForm = Partial<Branch> & { name: string; slug: string; address: string };

const emptyForm: BranchForm = { name: '', slug: '', address: '', phone: '', whatsapp: '', email: '', google_maps_url: '' };

const inputClass =
  'w-full text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg p-2.5 focus:ring-2 focus:ring-[#c5a059] focus:outline-none';

function Label({ children }: { children: React.ReactNode }) {
  return <span className="block text-micro font-bold uppercase text-[#e2e8f0]/70 mb-1">{children}</span>;
}

export default function BranchesPanel({ business, services, onChanged }: BranchesPanelProps) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [limits, setLimits] = useState<PlanLimits | null>(null);
  const [branchServices, setBranchServices] = useState<BranchService[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<BranchForm | null>(null);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [geoBusy, setGeoBusy] = useState<'search' | 'me' | null>(null);
  const [geoMsg, setGeoMsg] = useState('');

  const setPoint = (p: LatLng | null) => {
    if (!editing) return;
    setEditing({ ...editing, latitude: p ? Number(p.lat.toFixed(6)) : null, longitude: p ? Number(p.lng.toFixed(6)) : null });
  };

  /** Busca la dirección escrita en OpenStreetMap (Nominatim) y coloca el pin. */
  const searchAddress = async () => {
    if (!editing?.address) return;
    setGeoBusy('search');
    setGeoMsg('');
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ec&q=${encodeURIComponent(editing.address)}`;
      const res = await fetch(url, { headers: { 'Accept-Language': 'es' } });
      const data = await res.json();
      if (Array.isArray(data) && data[0]) {
        setPoint({ lat: Number(data[0].lat), lng: Number(data[0].lon) });
        setGeoMsg('Ubicación aproximada encontrada. Arrastra el pin o haz clic en el mapa para afinarla.');
      } else {
        setGeoMsg('No encontramos esa dirección. Haz clic en el mapa para marcar el local.');
      }
    } catch {
      setGeoMsg('No se pudo buscar la dirección. Haz clic en el mapa para marcar el local.');
    } finally {
      setGeoBusy(null);
    }
  };

  const useMyLocation = () => {
    if (!('geolocation' in navigator)) return setGeoMsg('Tu navegador no permite obtener la ubicación.');
    setGeoBusy('me');
    navigator.geolocation.getCurrentPosition(
      (pos) => { setPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setGeoBusy(null); setGeoMsg('Usamos tu ubicación actual: úsala solo si estás en el local.'); },
      () => { setGeoBusy(null); setGeoMsg('No pudimos obtener tu ubicación.'); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const load = async () => {
    setLoading(true);
    const [brs, lim] = await Promise.all([db.getBranches(business.id), db.getBusinessLimits(business.id)]);
    setBranches(brs);
    setLimits(lim);
    setBranchServices(await db.getBranchServices(brs.map((b) => b.id)));
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [business.id]);

  const activeCount = branches.filter((b) => b.is_active).length;
  const maxBranches = limits?.branches ?? null;
  const atLimit = maxBranches !== null && activeCount >= maxBranches;
  const notify = (ok: boolean, text: string) => setMessage({ ok, text });

  const openNew = () => {
    setGeoMsg('');
    setSlugTouched(false);
    setEditing({ ...emptyForm });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    try {
      setSaving(true);
      const payload = { ...editing, slug: slugify(editing.slug || editing.name) };
      if (editing.id) {
        await db.updateBranch(editing.id, payload);
        notify(true, 'Sucursal actualizada.');
      } else {
        await db.createBranch({ ...payload, business_id: business.id });
        notify(true, 'Sucursal creada. Activa los servicios y asigna el horario de tus profesionales en esta sucursal.');
      }
      setEditing(null);
      await load();
      onChanged();
    } catch (err: any) {
      notify(false, err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (branch: Branch) => {
    if (branch.is_main && branch.is_active) return notify(false, 'La sucursal principal no se puede desactivar.');
    try {
      await db.updateBranch(branch.id, { is_active: !branch.is_active });
      await load();
      onChanged();
    } catch (err: any) {
      notify(false, err.message);
    }
  };

  const remove = async (branch: Branch) => {
    const ok = await askConfirm({ title: `¿Eliminar la sucursal "${branch.name}"?`, message: 'No se puede deshacer.', confirmLabel: 'Eliminar sucursal', tone: 'danger' });
    if (!ok) return;
    try {
      await db.deleteBranch(branch.id);
      await load();
      onChanged();
    } catch (err: any) {
      notify(false, err.message);
    }
  };

  const rowFor = (branchId: string, serviceId: string): BranchService =>
    branchServices.find((r) => r.branch_id === branchId && r.service_id === serviceId) || {
      branch_id: branchId,
      service_id: serviceId,
      is_active: false,
      price_override: null,
    };

  const updateRow = async (row: BranchService) => {
    setBranchServices((prev) => [...prev.filter((r) => !(r.branch_id === row.branch_id && r.service_id === row.service_id)), row]);
    try {
      await db.setBranchService(row);
    } catch (err: any) {
      notify(false, err.message);
      load();
    }
  };

  if (loading) {
    return <div className="flex justify-center py-16"><Loader2 className="w-8 h-8 text-[#c5a059] animate-spin" /></div>;
  }

  const visibleBranches = branches.filter((b) => b.is_active);

  return (
    <div className="space-y-5 text-[#e2e8f0]" id="branches-panel">
      {/* Cabecera y límite del plan */}
      <div className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="font-display italic font-bold text-base text-[#c5a059] flex items-center gap-2">
            <Building2 className="w-4 h-4" /> Sucursales
          </h3>
          <p className="text-xs text-[#e2e8f0]/70 mt-0.5">
            {activeCount} de {maxBranches ?? '∞'} sucursales activas · Plan{' '}
            {business.subscription_status === 'trialing' ? 'Profesional (prueba)' : PLAN_NAMES[business.plan || 'profesional']}
          </p>
        </div>
        <button
          onClick={openNew}
          disabled={atLimit}
          className="bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-40 disabled:cursor-not-allowed text-[#0f1115] text-xs font-bold uppercase tracking-wider px-4 py-2.5 rounded-lg flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" /> Nueva sucursal
        </button>
      </div>

      {atLimit && (
        <Notice>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span>
            Alcanzaste el máximo de sucursales de tu plan.{' '}
            {maxBranches !== null && maxBranches >= 5 ? ENTERPRISE_NOTE : 'Cambia a un plan superior para agregar más.'}
          </span>
          <a
            href={`https://wa.me/${WHATSAPP_SALES}?text=${encodeURIComponent(`Hola, quiero agregar más sucursales para "${business.name}".`)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="shrink-0 font-bold text-[#c5a059] underline"
          >
            Hablar con un asesor
          </a>
        </div>
        </Notice>
      )}

      {message && (
        <p className={`text-xs rounded-xl p-3 border ${message.ok ? 'bg-emerald-950/30 border-emerald-900/50 text-emerald-300' : 'bg-red-950/30 border-red-900/50 text-red-300'}`} role="status">
          {message.text}
        </p>
      )}

      {/* Listado */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {branches.map((br) => (
          <article key={br.id} className={`bg-[#1c2128] border rounded-xl p-5 space-y-2 ${br.is_active ? 'border-[#2d333b]' : 'border-[#2d333b] opacity-60'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="font-bold text-sm flex items-center gap-1.5">
                  {br.name}
                  {br.is_main && <Star className="w-3.5 h-3.5 text-[#c5a059]" aria-label="Sucursal principal" />}
                </h4>
                <p className="text-xs text-[#e2e8f0]/70 flex items-start gap-1 mt-1">
                  <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#c5a059]/70" /> {br.address}
                </p>
                {!branchPoint(br) && (
                  <button
                    type="button"
                    onClick={() => { setSlugTouched(true); setEditing({ ...br }); }}
                    className="mt-1.5 text-micro font-bold text-amber-300 hover:underline"
                  >
                    Sin ubicación en el mapa · ubicarla
                  </button>
                )}
              </div>
              <div className="flex gap-1.5 shrink-0">
                <button onClick={() => { setSlugTouched(true); setEditing({ ...br }); }} className="p-1.5 rounded border border-[#2d333b] hover:bg-white/5" aria-label="Editar">
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                {!br.is_main && (
                  <>
                    <button onClick={() => toggleActive(br)} className="p-1.5 rounded border border-[#2d333b] hover:bg-white/5" aria-label={br.is_active ? 'Desactivar' : 'Activar'} title={br.is_active ? 'Desactivar' : 'Activar'}>
                      <Power className={`w-3.5 h-3.5 ${br.is_active ? 'text-emerald-400' : 'text-[#e2e8f0]/70'}`} />
                    </button>
                    <button onClick={() => remove(br)} className="p-1.5 rounded border border-red-900/30 text-red-400 hover:bg-red-500/10" aria-label="Eliminar">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-micro text-[#e2e8f0]/70">
              {br.phone && <span>📞 {br.phone}</span>}
              <span className="font-mono">SRI {br.sri_estab}-{br.sri_pto_emi} · próx. {String(br.sri_next_secuencial).padStart(9, '0')}</span>
              <span className="font-mono">/{business.slug}/{br.slug}</span>
            </div>
          </article>
        ))}
      </div>

      {/* Servicios por sucursal */}
      {visibleBranches.length > 0 && services.length > 0 && (
        <section className="bg-[#1c2128] border border-[#2d333b] rounded-xl p-5">
          <h4 className="text-sm font-bold">Servicios por sucursal</h4>
          <p className="text-micro text-[#e2e8f0]/70 mt-0.5">
            Activa en qué sucursales se ofrece cada servicio. Deja el precio vacío para usar el precio general.
          </p>
          <div className="overflow-x-auto mt-4">
            <table className="w-full text-xs text-left">
              <thead className="text-micro uppercase tracking-wider text-[#e2e8f0]/70">
                <tr>
                  <th className="py-2 pr-4">Servicio</th>
                  {visibleBranches.map((b) => (
                    <th key={b.id} className="py-2 pr-4 min-w-[150px]">{b.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#2d333b]">
                {services.map((srv) => (
                  <tr key={srv.id}>
                    <td className="py-2.5 pr-4">
                      <span className="font-semibold block">{srv.name}</span>
                      <span className="text-micro text-[#e2e8f0]/70 font-mono">General: {money(srv.price)}</span>
                    </td>
                    {visibleBranches.map((b) => {
                      const row = rowFor(b.id, srv.id);
                      return (
                        <td key={b.id} className="py-2.5 pr-4">
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={row.is_active}
                              onChange={(e) => updateRow({ ...row, is_active: e.target.checked })}
                              className="accent-[#c5a059] w-4 h-4"
                              aria-label={`${srv.name} en ${b.name}`}
                            />
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              disabled={!row.is_active}
                              defaultValue={row.price_override ?? ''}
                              placeholder={Number(srv.price).toFixed(2)}
                              onBlur={(e) => {
                                const v = e.target.value === '' ? null : Number(e.target.value);
                                if (v !== row.price_override) updateRow({ ...row, price_override: v });
                              }}
                              className="w-20 text-xs bg-[#0f1115] border border-[#2d333b] text-[#e2e8f0] rounded-lg px-2 py-1.5 disabled:opacity-30"
                              aria-label={`Precio de ${srv.name} en ${b.name}`}
                            />
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Modal de alta / edición */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <form onSubmit={save} className="bg-[#16191f] border border-[#2d333b] rounded-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-start justify-between">
              <h3 className="font-display italic font-bold text-lg text-[#c5a059]">{editing.id ? 'Editar sucursal' : 'Nueva sucursal'}</h3>
              <button type="button" onClick={() => setEditing(null)} className="p-1 text-[#e2e8f0]/70 hover:text-[#e2e8f0]" aria-label="Cerrar"><X className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label>
                <Label>Nombre</Label>
                <input                  required
                  minLength={2}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value, slug: slugTouched ? editing.slug : slugify(e.target.value) })}
                  className={inputClass}
                  placeholder="Ej. Norte, Mall del Sol"
 aria-label="Ej. Norte, Mall del Sol"
                />
              </label>
              <label>
                <Label>Enlace</Label>
                <input
                  required
                  value={editing.slug}
                  onChange={(e) => { setSlugTouched(true); setEditing({ ...editing, slug: slugify(e.target.value) }); }}
                  className={inputClass}
                />
                <span className="block text-micro text-[#e2e8f0]/70 mt-1 truncate">/{business.slug}/{editing.slug || '…'}</span>
              </label>
              <label className="sm:col-span-2">
                <Label>Dirección</Label>
                <input required minLength={5} value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} className={inputClass} />
              </label>
              <label>
                <Label>Teléfono</Label>
                <input value={editing.phone || ''} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} className={inputClass} inputMode="tel" />
              </label>
              <label>
                <Label>WhatsApp</Label>
                <input value={editing.whatsapp || ''} onChange={(e) => setEditing({ ...editing, whatsapp: e.target.value })} className={inputClass} inputMode="tel" />
              </label>
              <label className="sm:col-span-2">
                <Label>Enlace de Google Maps (opcional)</Label>
                <input                  type="url"
                  value={editing.google_maps_url || ''}
                  onChange={(e) => {
                    const url = e.target.value;
                    const p = parseCoordinates(url);
                    setEditing({ ...editing, google_maps_url: url, ...(p ? { latitude: p.lat, longitude: p.lng } : {}) });
                    if (p) setGeoMsg('Tomamos la ubicación del enlace de Google Maps.');
                  }}
                  className={inputClass}
                  placeholder="https://maps.google.com/…"
 aria-label="Enlace del archivo o imagen"
                />
              </label>
            </div>

            <fieldset className="border-t border-[#2d333b] pt-3 space-y-2">
              <legend className="text-micro font-bold uppercase text-[#e2e8f0]/70 pr-2">Ubicación en el mapa</legend>
              <p className="text-micro text-[#e2e8f0]/70">Tus clientes verán esta sucursal en el mapa y cuál les queda más cerca. Haz clic en el mapa o arrastra el pin.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={searchAddress} disabled={!editing.address || geoBusy !== null} className="inline-flex items-center gap-1.5 text-xs font-semibold bg-[#0f1115] border border-[#2d333b] hover:border-[#c5a059]/50 px-3 py-2 rounded-lg disabled:opacity-50">
                  {geoBusy === 'search' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5 text-[#c5a059]" />} Buscar la dirección
                </button>
                <button type="button" onClick={useMyLocation} disabled={geoBusy !== null} className="inline-flex items-center gap-1.5 text-xs font-semibold bg-[#0f1115] border border-[#2d333b] hover:border-[#c5a059]/50 px-3 py-2 rounded-lg disabled:opacity-50">
                  {geoBusy === 'me' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LocateFixed className="w-3.5 h-3.5 text-sky-300" />} Estoy en el local
                </button>
                {branchPoint(editing) && (
                  <button type="button" onClick={() => setPoint(null)} className="text-xs text-[#e2e8f0]/70 hover:text-red-300 px-2">Quitar ubicación</button>
                )}
              </div>
              <Suspense fallback={<div className="h-56 rounded-xl border border-[#2d333b] bg-[#0f1115] animate-pulse" />}>
                <BranchMap
                  points={branchPoint(editing) ? [{ ...branchPoint(editing)!, id: 'edit', label: editing.name || 'Sucursal', sublabel: editing.address }] : []}
                  selectedId="edit"
                  onPick={setPoint}
                  className="h-56"
                />
              </Suspense>
              <p className="text-micro text-[#e2e8f0]/70 font-mono">
                {branchPoint(editing) ? `${editing.latitude}, ${editing.longitude}` : 'Sin ubicación todavía'}
              </p>
              {geoMsg && <p className="text-micro text-sky-200/80" role="status">{geoMsg}</p>}
            </fieldset>
            <fieldset className="border-t border-[#2d333b] pt-3 grid grid-cols-3 gap-3">
              <legend className="text-micro font-bold uppercase text-[#e2e8f0]/70 pr-2">Facturación SRI</legend>
              <label>
                <Label>Establecimiento</Label>
                <input                  value={editing.sri_estab || ''}
                  maxLength={3}
                  onChange={(e) => setEditing({ ...editing, sri_estab: e.target.value.replace(/\D/g, '') })}
                  className={inputClass}
                  placeholder="Automático"
 aria-label="Automático"
                />
              </label>
              <label>
                <Label>Punto de emisión</Label>
                <input                  value={editing.sri_pto_emi || ''}
                  maxLength={3}
                  onChange={(e) => setEditing({ ...editing, sri_pto_emi: e.target.value.replace(/\D/g, '') })}
                  className={inputClass}
                  placeholder="001"
 aria-label="001"
                />
              </label>
              {editing.id && (
                <label>
                  <Label>Próximo secuencial</Label>
                  <input
                    type="number"
                    min={1}
                    value={editing.sri_next_secuencial || 1}
                    onChange={(e) => setEditing({ ...editing, sri_next_secuencial: Number(e.target.value) })}
                    className={inputClass}
                  />
                </label>
              )}
              <p className="col-span-3 text-micro text-[#e2e8f0]/70">
                Debe coincidir con el establecimiento registrado en tu RUC. Si lo dejas vacío se asigna el siguiente disponible.
              </p>
            </fieldset>
            <button type="submit" disabled={saving} className="w-full bg-[#c5a059] hover:bg-[#b08d4a] disabled:opacity-60 text-[#0f1115] font-bold text-xs uppercase tracking-wider py-3 rounded-lg flex items-center justify-center gap-2">
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {editing.id ? 'Guardar cambios' : 'Crear sucursal'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
