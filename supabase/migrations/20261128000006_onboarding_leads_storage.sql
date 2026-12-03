-- =====================================================================
-- 0006 · FASE 5 + LANDING: AUTOREGISTRO DE NEGOCIOS, LEADS Y STORAGE
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Leads de la landing para dueños de locales
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.leads (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name TEXT NOT NULL CHECK (char_length(business_name) BETWEEN 2 AND 120),
  contact_name  TEXT NOT NULL CHECK (char_length(contact_name) BETWEEN 2 AND 120),
  email         TEXT NOT NULL CHECK (char_length(email) <= 160),
  phone         TEXT CHECK (char_length(phone) <= 40),
  city          TEXT CHECK (char_length(city) <= 80),
  category      TEXT CHECK (char_length(category) <= 80),
  message       TEXT CHECK (char_length(message) <= 2000),
  source        TEXT NOT NULL DEFAULT 'landing',
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'won', 'lost')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_leads_created ON public.leads(created_at DESC);
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Leads visibles para superadmin" ON public.leads;
CREATE POLICY "Leads visibles para superadmin"
  ON public.leads FOR SELECT USING (public.is_superadmin(auth.uid()));
DROP POLICY IF EXISTS "Leads gestionados por superadmin" ON public.leads;
CREATE POLICY "Leads gestionados por superadmin"
  ON public.leads FOR UPDATE USING (public.is_superadmin(auth.uid())) WITH CHECK (public.is_superadmin(auth.uid()));
-- La inserción la hace el servidor (/api/leads) con validación y límite de frecuencia.

-- ---------------------------------------------------------------------
-- 2. Autoregistro: un usuario crea su negocio y queda como propietario
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_my_business(
  p_name        TEXT,
  p_slug        TEXT,
  p_category    TEXT,
  p_phone       TEXT,
  p_address     TEXT,
  p_description TEXT DEFAULT NULL
)
RETURNS public.businesses
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid  UUID := auth.uid();
  v_slug TEXT;
  v_biz  public.businesses%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para registrar tu negocio';
  END IF;
  IF NOT public.is_superadmin(v_uid) AND EXISTS (
    SELECT 1 FROM public.business_members WHERE user_id = v_uid AND role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Tu cuenta ya tiene un negocio registrado. Escríbenos para agregar más sucursales.';
  END IF;
  IF char_length(TRIM(COALESCE(p_name, ''))) < 2 THEN
    RAISE EXCEPTION 'El nombre del negocio es obligatorio';
  END IF;
  IF char_length(TRIM(COALESCE(p_phone, ''))) < 7 THEN
    RAISE EXCEPTION 'Ingresa un teléfono de contacto válido';
  END IF;
  IF char_length(TRIM(COALESCE(p_address, ''))) < 5 THEN
    RAISE EXCEPTION 'Ingresa la dirección del local';
  END IF;

  v_slug := trim(both '-' FROM regexp_replace(lower(COALESCE(NULLIF(TRIM(p_slug), ''), p_name)), '[^a-z0-9]+', '-', 'g'));
  IF v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR char_length(v_slug) < 3 THEN
    RAISE EXCEPTION 'La dirección web (slug) debe tener al menos 3 letras o números';
  END IF;
  IF EXISTS (SELECT 1 FROM public.businesses WHERE slug = v_slug) THEN
    RAISE EXCEPTION 'La dirección web "%" ya está en uso, elige otra', v_slug;
  END IF;

  INSERT INTO public.businesses (name, slug, description, category, phone, address, is_visible, plan, status)
  VALUES (TRIM(p_name), v_slug, NULLIF(TRIM(p_description), ''), COALESCE(NULLIF(TRIM(p_category), ''), 'General'),
          TRIM(p_phone), TRIM(p_address), FALSE, 'free', 'active')
  RETURNING * INTO v_biz;

  INSERT INTO public.business_members (business_id, user_id, role) VALUES (v_biz.id, v_uid, 'owner');
  RETURN v_biz;
EXCEPTION
  WHEN check_violation THEN
    RAISE EXCEPTION 'La dirección web "%" no está permitida, elige otra', v_slug;
END;
$$;
GRANT EXECUTE ON FUNCTION public.create_my_business(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT) TO authenticated;

-- Cuando el súper admin crea un negocio desde su panel, no hay propietario aún (se asigna después).

-- ---------------------------------------------------------------------
-- 3. Storage para imágenes (reemplaza base64 en columnas TEXT)
--    Ruta obligatoria: business/<business_id>/<archivo>
-- ---------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('media', 'media', TRUE, 5242880,
        ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf'])
ON CONFLICT (id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.storage_business_from_path(p_name TEXT)
RETURNS UUID
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF split_part(p_name, '/', 1) <> 'business' THEN
    RETURN NULL;
  END IF;
  RETURN split_part(p_name, '/', 2)::UUID;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

DROP POLICY IF EXISTS "media: subida por personal del negocio" ON storage.objects;
CREATE POLICY "media: subida por personal del negocio"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'media' AND public.is_business_staff(auth.uid(), public.storage_business_from_path(name)));

DROP POLICY IF EXISTS "media: actualización por personal del negocio" ON storage.objects;
CREATE POLICY "media: actualización por personal del negocio"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'media' AND public.is_business_staff(auth.uid(), public.storage_business_from_path(name)));

DROP POLICY IF EXISTS "media: borrado por personal del negocio" ON storage.objects;
CREATE POLICY "media: borrado por personal del negocio"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'media' AND public.is_business_staff(auth.uid(), public.storage_business_from_path(name)));
