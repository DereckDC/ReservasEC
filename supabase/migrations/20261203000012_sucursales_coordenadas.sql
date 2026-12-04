-- =====================================================================
-- Coordenadas de cada sucursal para el mapa público del negocio
-- =====================================================================
ALTER TABLE public.branches
  ADD COLUMN IF NOT EXISTS latitude  DOUBLE PRECISION CHECK (latitude  BETWEEN -90  AND 90),
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180);

-- Rellenar desde enlaces de Google Maps que ya traen coordenadas (".../@-0.18,-78.48,17z" o "?q=-0.18,-78.48")
UPDATE public.branches b SET
  latitude  = (m)[1]::DOUBLE PRECISION,
  longitude = (m)[2]::DOUBLE PRECISION
FROM (
  SELECT id, COALESCE(
    regexp_match(google_maps_url, '@(-?\d+\.\d+),(-?\d+\.\d+)'),
    regexp_match(google_maps_url, '[?&](?:q|ll|query)=(-?\d+\.\d+),\s*(-?\d+\.\d+)')
  ) AS m
  FROM public.branches
  WHERE google_maps_url IS NOT NULL
) s
WHERE s.id = b.id AND s.m IS NOT NULL AND b.latitude IS NULL;
