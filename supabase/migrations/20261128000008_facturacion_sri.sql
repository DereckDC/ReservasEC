-- =====================================================================
-- 0008 · FACTURACIÓN ELECTRÓNICA SRI Y PREPARACIÓN DE DECLARACIONES
-- - Configuración tributaria por negocio (RUC, establecimiento, firma .p12 cifrada)
-- - Facturas electrónicas (clave de acceso, XML firmado, autorización)
-- - Declaraciones: resumen de IVA por periodo y seguimiento de vencimientos
-- Nota: el SRI no expone una API pública para PRESENTAR el formulario 104;
-- la plataforma lo calcula y el dueño lo presenta en SRI en línea.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Configuración tributaria (solo servidor: contiene la firma cifrada)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.business_tax_settings (
  business_id             UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  enabled                 BOOLEAN NOT NULL DEFAULT FALSE,
  ruc                     TEXT CHECK (ruc IS NULL OR ruc ~ '^[0-9]{13}$'),
  razon_social            TEXT,
  nombre_comercial        TEXT,
  dir_matriz              TEXT,
  dir_establecimiento     TEXT,
  estab                   TEXT NOT NULL DEFAULT '001' CHECK (estab ~ '^[0-9]{3}$'),
  pto_emi                 TEXT NOT NULL DEFAULT '001' CHECK (pto_emi ~ '^[0-9]{3}$'),
  next_secuencial         INT NOT NULL DEFAULT 1 CHECK (next_secuencial BETWEEN 1 AND 999999999),
  ambiente                TEXT NOT NULL DEFAULT '1' CHECK (ambiente IN ('1', '2')), -- 1 pruebas, 2 producción
  regimen                 TEXT NOT NULL DEFAULT 'general'
                          CHECK (regimen IN ('general', 'rimpe_emprendedor', 'rimpe_negocio_popular')),
  obligado_contabilidad   BOOLEAN NOT NULL DEFAULT FALSE,
  contribuyente_especial  TEXT,
  agente_retencion        TEXT,
  iva_rate                NUMERIC(5,2) NOT NULL DEFAULT 15 CHECK (iva_rate IN (0, 5, 8, 12, 13, 14, 15)),
  prices_include_tax      BOOLEAN NOT NULL DEFAULT TRUE,
  auto_invoice            BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_days           INT NOT NULL DEFAULT 5 CHECK (reminder_days BETWEEN 0 AND 30),
  cert_p12_encrypted      TEXT,
  cert_password_encrypted TEXT,
  cert_subject            TEXT,
  cert_valid_to           TIMESTAMPTZ,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.business_tax_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.business_tax_settings FROM anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Datos de facturación del cliente
-- ---------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS tax_id_type TEXT,
  ADD COLUMN IF NOT EXISTS tax_id TEXT,
  ADD COLUMN IF NOT EXISTS billing_name TEXT,
  ADD COLUMN IF NOT EXISTS billing_address TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_tax_id_type_check') THEN
    -- 04 RUC · 05 cédula · 06 pasaporte · 07 consumidor final
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_tax_id_type_check
      CHECK (tax_id_type IS NULL OR tax_id_type IN ('04', '05', '06', '07'));
  END IF;
END $$;

-- ---------------------------------------------------------------------
-- 3. Facturas electrónicas
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.electronic_invoices (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id          UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  appointment_id       UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
  payment_id           UUID REFERENCES public.payments(id) ON DELETE SET NULL,
  doc_type             TEXT NOT NULL DEFAULT '01', -- 01 factura
  ambiente             TEXT NOT NULL CHECK (ambiente IN ('1', '2')),
  estab                TEXT NOT NULL,
  pto_emi              TEXT NOT NULL,
  secuencial           INT NOT NULL,
  numero               TEXT NOT NULL, -- 001-001-000000123
  clave_acceso         TEXT NOT NULL UNIQUE CHECK (clave_acceso ~ '^[0-9]{49}$'),
  fecha_emision        DATE NOT NULL,
  buyer_id_type        TEXT NOT NULL CHECK (buyer_id_type IN ('04', '05', '06', '07')),
  buyer_id             TEXT NOT NULL,
  buyer_name           TEXT NOT NULL,
  buyer_email          TEXT,
  buyer_address        TEXT,
  iva_rate             NUMERIC(5,2) NOT NULL,
  subtotal_iva         NUMERIC(12,2) NOT NULL DEFAULT 0,
  subtotal_0           NUMERIC(12,2) NOT NULL DEFAULT 0,
  iva                  NUMERIC(12,2) NOT NULL DEFAULT 0,
  total                NUMERIC(12,2) NOT NULL,
  forma_pago           TEXT NOT NULL DEFAULT '01',
  items                JSONB NOT NULL,
  status               TEXT NOT NULL DEFAULT 'pending'
                       CHECK (status IN ('pending', 'signed', 'received', 'authorized', 'rejected', 'error')),
  sri_messages         JSONB,
  authorization_number TEXT,
  authorized_at        TIMESTAMPTZ,
  xml_signed           TEXT,
  xml_authorized       TEXT,
  created_by           UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, ambiente, estab, pto_emi, secuencial)
);
CREATE INDEX IF NOT EXISTS idx_electronic_invoices_business ON public.electronic_invoices(business_id, fecha_emision DESC);
-- Una cita solo puede tener una factura vigente
CREATE UNIQUE INDEX IF NOT EXISTS uq_electronic_invoices_appointment_active
  ON public.electronic_invoices(appointment_id)
  WHERE appointment_id IS NOT NULL AND status IN ('pending', 'signed', 'received', 'authorized');
ALTER TABLE public.electronic_invoices ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Facturas visibles para el personal y el comprador" ON public.electronic_invoices;
CREATE POLICY "Facturas visibles para el personal y el comprador"
  ON public.electronic_invoices FOR SELECT
  USING (
    public.is_business_staff(auth.uid(), business_id)
    OR EXISTS (SELECT 1 FROM public.appointments a WHERE a.id = appointment_id AND a.client_id = auth.uid())
  );
-- Sin políticas de escritura: las facturas las emite el servidor.

DROP TRIGGER IF EXISTS trg_electronic_invoices_touch ON public.electronic_invoices;
CREATE TRIGGER trg_electronic_invoices_touch
  BEFORE UPDATE ON public.electronic_invoices
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- Secuencial atómico por negocio (solo servidor)
CREATE OR REPLACE FUNCTION public.allocate_invoice_secuencial(p_business_id UUID)
RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_seq INT;
BEGIN
  UPDATE public.business_tax_settings
  SET next_secuencial = next_secuencial + 1, updated_at = NOW()
  WHERE business_id = p_business_id
  RETURNING next_secuencial - 1 INTO v_seq;
  IF v_seq IS NULL THEN
    RAISE EXCEPTION 'El negocio no tiene configuración tributaria';
  END IF;
  RETURN v_seq;
END;
$$;
REVOKE ALL ON FUNCTION public.allocate_invoice_secuencial(UUID) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Declaraciones (seguimiento por periodo)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tax_declarations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id  UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  form         TEXT NOT NULL DEFAULT '104',
  period_key   TEXT NOT NULL, -- 2026-11 (mensual) o 2026-S2 (semestral)
  period_from  DATE NOT NULL,
  period_to    DATE NOT NULL,
  due_date     DATE NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'declared')),
  summary      JSONB,
  declared_at  TIMESTAMPTZ,
  declared_by  UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reminder_sent_at TIMESTAMPTZ,
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, form, period_key)
);
ALTER TABLE public.tax_declarations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Declaraciones visibles para administradores" ON public.tax_declarations;
CREATE POLICY "Declaraciones visibles para administradores"
  ON public.tax_declarations FOR SELECT
  USING (public.is_business_admin(auth.uid(), business_id));

DROP POLICY IF EXISTS "Declaraciones gestionadas por administradores" ON public.tax_declarations;
CREATE POLICY "Declaraciones gestionadas por administradores"
  ON public.tax_declarations FOR UPDATE
  USING (public.is_business_admin(auth.uid(), business_id))
  WITH CHECK (public.is_business_admin(auth.uid(), business_id));

-- Resumen de IVA del periodo a partir de las facturas AUTORIZADAS
CREATE OR REPLACE FUNCTION public.tax_period_summary(p_business_id UUID, p_from DATE, p_to DATE)
RETURNS JSONB
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF NOT public.is_business_admin(auth.uid(), p_business_id)
     AND COALESCE(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'No autorizado';
  END IF;

  WITH inv AS (
    SELECT * FROM public.electronic_invoices
    WHERE business_id = p_business_id AND status = 'authorized'
      AND fecha_emision BETWEEN p_from AND p_to
  ),
  pending_apts AS (
    SELECT a.id, a.price_at_booking
    FROM public.appointments a
    WHERE a.business_id = p_business_id
      AND a.status = 'attended'
      AND a.appointment_date BETWEEN p_from AND p_to
      AND NOT EXISTS (
        SELECT 1 FROM public.electronic_invoices e
        WHERE e.appointment_id = a.id AND e.status = 'authorized'
      )
  )
  SELECT jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'invoices', (SELECT COUNT(*) FROM inv),
    'subtotal_iva', (SELECT COALESCE(SUM(subtotal_iva), 0) FROM inv),
    'subtotal_0', (SELECT COALESCE(SUM(subtotal_0), 0) FROM inv),
    'iva', (SELECT COALESCE(SUM(iva), 0) FROM inv),
    'total', (SELECT COALESCE(SUM(total), 0) FROM inv),
    'by_rate', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('rate', iva_rate, 'base', base, 'iva', iva, 'count', c) ORDER BY iva_rate DESC), '[]'::JSONB)
      FROM (SELECT iva_rate, SUM(subtotal_iva) AS base, SUM(iva) AS iva, COUNT(*) AS c FROM inv GROUP BY iva_rate) t
    ),
    'not_authorized', (
      SELECT COUNT(*) FROM public.electronic_invoices
      WHERE business_id = p_business_id AND fecha_emision BETWEEN p_from AND p_to
        AND status IN ('pending', 'signed', 'received', 'error', 'rejected')
    ),
    'attended_without_invoice', (SELECT COUNT(*) FROM pending_apts),
    'attended_without_invoice_amount', (SELECT COALESCE(SUM(price_at_booking), 0) FROM pending_apts)
  ) INTO v_result;

  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.tax_period_summary(UUID, DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.tax_period_summary(UUID, DATE, DATE) TO authenticated;
