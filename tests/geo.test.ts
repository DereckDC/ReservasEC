import { describe, expect, it } from 'vitest';
import { branchPoint, distanceKm, formatDistance, parseCoordinates } from '../src/lib/geo';

describe('parseCoordinates', () => {
  it('lee el formato @lat,lng de Google Maps', () => {
    expect(parseCoordinates('https://www.google.com/maps/place/X/@-0.1808,-78.4797,17z')).toEqual({ lat: -0.1808, lng: -78.4797 });
  });
  it('prefiere el punto exacto !3d!4d', () => {
    expect(parseCoordinates('https://www.google.com/maps/place/X/@-0.1,-78.4,17z/data=!3d-0.1808!4d-78.4797')).toEqual({ lat: -0.1808, lng: -78.4797 });
  });
  it('lee ?q=lat,lng y coordenadas pegadas', () => {
    expect(parseCoordinates('https://maps.google.com/?q=-2.17,-79.92')).toEqual({ lat: -2.17, lng: -79.92 });
    expect(parseCoordinates(' -2.17, -79.92 ')).toEqual({ lat: -2.17, lng: -79.92 });
  });
  it('devuelve null si no hay coordenadas', () => {
    expect(parseCoordinates('https://maps.app.goo.gl/abc123')).toBeNull();
    expect(parseCoordinates('https://maps.google.com/?q=Av.+Amazonas,+Quito')).toBeNull();
    expect(parseCoordinates(null)).toBeNull();
  });
});

describe('distancias', () => {
  it('calcula la distancia aproximada entre dos puntos de Quito', () => {
    const km = distanceKm({ lat: -0.1808, lng: -78.4797 }, { lat: -0.1582, lng: -78.4712 });
    expect(km).toBeGreaterThan(2.5);
    expect(km).toBeLessThan(2.9);
  });
  it('formatea metros y kilómetros', () => {
    expect(formatDistance(0.853)).toBe('850 m');
    expect(formatDistance(3.24)).toBe('3,2 km');
  });
  it('ignora sucursales sin coordenadas', () => {
    expect(branchPoint({ latitude: null, longitude: -78 })).toBeNull();
    expect(branchPoint({ latitude: -0.18, longitude: -78.48 })).toEqual({ lat: -0.18, lng: -78.48 });
  });
});
