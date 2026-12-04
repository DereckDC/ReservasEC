/** Utilidades de ubicación para el mapa de sucursales. */

export interface LatLng {
  lat: number;
  lng: number;
}

const isValid = (lat: number, lng: number) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Coordenadas de una sucursal (o null si no las tiene). */
export function branchPoint(b: { latitude?: number | null; longitude?: number | null }): LatLng | null {
  if (b.latitude == null || b.longitude == null) return null;
  const lat = Number(b.latitude);
  const lng = Number(b.longitude);
  return isValid(lat, lng) ? { lat, lng } : null;
}

/**
 * Extrae coordenadas de un enlace de Google Maps cuando las trae:
 * ".../@-0.18,-78.48,17z", "?q=-0.18,-78.48", "!3d-0.18!4d-78.48" o "-0.18, -78.48" pegado tal cual.
 * Los enlaces cortos (maps.app.goo.gl) no traen coordenadas.
 */
export function parseCoordinates(text?: string | null): LatLng | null {
  if (!text) return null;
  const raw = decodeURIComponent(String(text)).trim();
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|query|destination)=(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/,
    /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/,
  ];
  for (const re of patterns) {
    const m = raw.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (isValid(lat, lng)) return { lat, lng };
    }
  }
  return null;
}

/** Distancia en km entre dos puntos (fórmula de Haversine). */
export function distanceKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "850 m" o "3,2 km". */
export function formatDistance(km: number): string {
  if (km < 1) return `${Math.max(Math.round(km * 1000 / 10) * 10, 10)} m`;
  return `${km.toLocaleString('es-EC', { maximumFractionDigits: km < 10 ? 1 : 0 })} km`;
}

/** Enlace para pedir indicaciones en Google Maps. */
export function directionsUrl(point: LatLng | null, address: string): string {
  const dest = point ? `${point.lat},${point.lng}` : address;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}`;
}
