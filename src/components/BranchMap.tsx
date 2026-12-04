import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LatLng } from '../lib/geo';

export interface MapPoint extends LatLng {
  id: string;
  label: string;
  sublabel?: string;
}

interface BranchMapProps {
  points: MapPoint[];
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  userLocation?: LatLng | null;
  /** Modo selector: un clic en el mapa (o arrastrar el pin) fija la ubicación */
  onPick?: (point: LatLng) => void;
  className?: string;
}

const QUITO: L.LatLngTuple = [-0.1807, -78.4678];

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const pinIcon = (active: boolean) =>
  L.divIcon({
    className: '',
    html: `<div class="rec-pin ${active ? 'rec-pin--active' : ''}"><span></span></div>`,
    iconSize: active ? [34, 34] : [26, 26],
    iconAnchor: active ? [17, 34] : [13, 26],
    popupAnchor: [0, active ? -32 : -24],
  });

const userIcon = L.divIcon({
  className: '',
  html: '<div class="rec-user"><span></span></div>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

/** Mapa de sucursales (OpenStreetMap + Leaflet, sin claves de API). */
export default function BranchMap({ points, selectedId, onSelect, userLocation, onPick, className = '' }: BranchMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const markersRef = useRef<Record<string, L.Marker>>({});
  const onSelectRef = useRef(onSelect);
  const onPickRef = useRef(onPick);
  onSelectRef.current = onSelect;
  onPickRef.current = onPick;

  // Crear el mapa una sola vez
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      center: QUITO,
      zoom: 12,
      scrollWheelZoom: false, // no secuestrar el scroll de la página
      attributionControl: true,
    });
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    map.on('click', (e: L.LeafletMouseEvent) => onPickRef.current?.({ lat: e.latlng.lat, lng: e.latlng.lng }));
    // La rueda del ratón hace zoom solo después de interactuar con el mapa
    map.on('focus click', () => map.scrollWheelZoom.enable());
    map.on('blur mouseout', () => map.scrollWheelZoom.disable());
    mapRef.current = map;
    // El contenedor puede cambiar de tamaño al animarse la página
    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(containerRef.current);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Marcadores
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    markersRef.current = {};

    points.forEach((p) => {
      const active = p.id === selectedId;
      const marker = L.marker([p.lat, p.lng], {
        icon: pinIcon(active),
        zIndexOffset: active ? 1000 : 0,
        draggable: Boolean(onPick),
        title: p.label,
        keyboard: true,
      })
        .bindPopup(
          `<strong>${escapeHtml(p.label)}</strong>${p.sublabel ? `<br/><span>${escapeHtml(p.sublabel)}</span>` : ''}`,
          { closeButton: false }
        )
        .on('click', () => onSelectRef.current?.(p.id))
        .addTo(layer);
      if (onPick) {
        marker.on('dragend', () => {
          const ll = marker.getLatLng();
          onPickRef.current?.({ lat: ll.lat, lng: ll.lng });
        });
      }
      markersRef.current[p.id] = marker;
    });

    if (userLocation) {
      L.marker([userLocation.lat, userLocation.lng], { icon: userIcon, interactive: false, keyboard: false }).addTo(layer);
    }
  }, [points, selectedId, userLocation, onPick]);

  // Encuadre: al abrir y al compartir la ubicación se ve todo; al elegir una sucursal se centra en ella
  const fittedRef = useRef(false);
  const selectionSeenRef = useRef(false);
  const fitAll = (animate: boolean) => {
    const map = mapRef.current;
    if (!map) return;
    const all: L.LatLngTuple[] = points.map((p) => [p.lat, p.lng]);
    if (userLocation) all.push([userLocation.lat, userLocation.lng]);
    if (all.length > 1) {
      const opts = { padding: [40, 40] as L.PointTuple, maxZoom: 15 };
      animate ? map.flyToBounds(L.latLngBounds(all), { ...opts, duration: 0.6 }) : map.fitBounds(L.latLngBounds(all), opts);
    } else if (all.length === 1) {
      map.setView(all[0], 16);
    }
  };

  useEffect(() => {
    if (!points.length) return;
    fitAll(fittedRef.current);
    fittedRef.current = true;
  }, [userLocation, points.length]);

  useEffect(() => {
    const map = mapRef.current;
    const selected = points.find((p) => p.id === selectedId);
    if (!map || !selected || onPick) return;
    // Al abrir no se muestra el globo: taparía el mapa antes de que el usuario haga nada
    if (!selectionSeenRef.current) {
      selectionSeenRef.current = true;
      return;
    }
    if (!map.getBounds().pad(-0.1).contains([selected.lat, selected.lng])) {
      map.flyTo([selected.lat, selected.lng], Math.max(map.getZoom(), 14), { duration: 0.6 });
    }
    markersRef.current[selected.id]?.openPopup();
  }, [selectedId]);

  return (
    <div
      ref={containerRef}
      className={`rec-map w-full rounded-xl overflow-hidden border border-[#2d333b] bg-[#0f1115] ${className}`}
      role="region"
      aria-label="Mapa de sucursales"
    />
  );
}
