# Análisis de ReservasEC (ReservasEC) — diagnóstico inicial

Fecha: 2026-11-28. Basado en lectura de `server.ts`, `supabase_schema.sql`, `src/lib/db.ts`, `src/types.ts`, `BookingCalendar.tsx`, `App.tsx` y configuración.

## 1. Qué es hoy
SPA React 19 + Vite + Tailwind 4, servidor Express mínimo (solo correos SMTP), Supabase (Postgres + Auth + RLS). Despliegue previsto en Vercel (`vercel.json`). ~8.200 líneas en `src/`, con `AdminPanel.tsx` (2.862) y `SuperAdminPanel.tsx` (1.073) como componentes monolíticos.

## 2. Hallazgos críticos (seguridad)
1. **Escalada a superadmin en el trigger `handle_new_user`**: lee `raw_user_meta_data->>'role'` sin validar. Cualquiera puede registrarse con `role: superadmin` desde `signUp` y tomar control total. Además, el primer usuario siempre es superadmin (condición de carrera / toma en despliegues nuevos).
2. **El modelo NO es multi-tenant real**: una cuenta tiene un solo `business_id` en `profiles`; no existe tabla `tenants`/`memberships`. Un cliente está ligado globalmente, sin aislamiento por negocio (p. ej. `profiles` legibles por cualquier autenticado: expone emails y teléfonos de todos).
3. **Citas legibles sin filtro en el cliente**: `BookingCalendar` llama `getAppointments()` sin filtro para calcular horarios; por RLS un cliente solo ve las suyas, así que **no ve las citas de otros y puede reservar horarios ya ocupados** (doble reserva). Falta restricción en BD (`EXCLUDE` por profesional + rango) o una función RPC de disponibilidad.
4. **`/api/notify-*` sin autenticación**: cualquiera puede disparar correos (spam/relay) y, con `appointmentId`, filtrar emails de cliente/admin. Además el HTML de correo interpola datos sin escapar (inyección HTML). Usa la anon key en servidor, así que RLS bloquea la consulta: en la práctica solo usa el `appointment` que manda el navegador (confiable por el cliente).
5. **Credenciales en repo**: el `db.ts` de la raíz (duplicado, 1.034 líneas, versión antigua) tenía URL y anon key de Supabase hardcodeadas como fallback. La anon key es pública por diseño, pero conviene rotarla y eliminar el archivo. Hay que revisar el historial de git.
6. **Historial clínico**: `client_histories` expone datos de salud; el staff de cualquier rol `professional` ve todo el negocio. Requiere revisión de privacidad (LOPDP Ecuador) y cifrado/auditoría.
7. `reviews`: cualquier cliente puede reseñar sin haber tenido cita (`is_verified` por defecto TRUE).

## 3. Hallazgos funcionales / calidad
- **Zona horaria y slots**: `calculateSlots` usa `new Date()` y avanza por pasos de la duración del servicio (no de una grilla fija), no considera horas pasadas del día actual, ni descansos, ni excepciones/feriados. Horas guardadas como `VARCHAR(5)`.
- **Analytics**: calculadas en el navegador descargando todas las citas (no escala). `getGlobalSuperadminAnalytics` lee `a.price`, campo que no existe en `appointments` → ingresos globales siempre 0. El ingreso usa el precio actual del servicio, no el precio al momento de la cita (falta `price_at_booking`). Rating por defecto 5.0 sin reseñas.
- **Estados inconsistentes**: BD permite `pending|reserved|attended|cancelled`; el front/README usan además `confirmed|completed`.
- **Enrutamiento artesanal** con `pushState` y slugs en la raíz (`/mi-negocio`) que pueden colisionar con rutas reservadas. No hay SEO/SSR para el portal público.
- **Despliegue incoherente**: `vercel.json` reescribe `/api/*` a funciones que no existen (`/api` no está en el repo); el Express solo sirve en servidores Node. En Vercel los correos no funcionan.
- **Imágenes en base64** dentro de columnas TEXT (logos, certificados): infla la BD; usar Supabase Storage.
- `.env.example` menciona Gemini sin uso; `@google/genai` es dependencia sobrante. Nombre de paquete `react-example`. Cero tests, sin CI, sin migraciones versionadas (el schema hace `DROP TABLE ... CASCADE`: **destruye datos si se re-ejecuta**).
- README menciona `BookingModal.tsx`, `ClientHistoryModal.tsx` e `insert_business_example.sql` que no existen.

## 4. Plan propuesto (por fases)
**Fase 0 – Base y seguridad (primero)**
- Rama `develop`/`feat/*`; eliminar `db.ts` raíz; lint + typecheck en CI.
- Corregir trigger de roles (rol siempre `client`; superadmin solo por seed manual).
- Migraciones versionadas (`supabase/migrations`) sin `DROP`.
- Autenticar endpoints del servidor (JWT de Supabase) y usar service role solo en servidor.

**Fase 1 – Multi-tenant real**
- Tablas `tenants` (negocio), `tenant_members` (rol por negocio), `business_id` en todas las tablas con RLS basada en membership; slug reservado; subdominio o ruta `/{slug}`.
- Planes/suscripción por tenant (base para SaaS).

**Fase 2 – Agendamiento robusto**
- RPC `get_available_slots(professional, date, service)` y `create_appointment` transaccional con `EXCLUDE USING gist` (anti doble reserva); timezone `America/Guayaquil`; descansos, feriados, buffer, anticipación mínima, reserva sin registro (invitado).

**Fase 3 – Pagos con PayPhone**
- Servicio en servidor (`/api/payments/*`): crear transacción (Cajita de Pagos / Link de pago), tabla `payments` (monto, impuestos IVA, `clientTransactionId`, estado), confirmación server-to-server (`Confirm` endpoint de PayPhone) tras el redirect, cita pasa a `reserved` solo con pago aprobado, expiración de citas impagas, reembolsos/anulación, credenciales PayPhone **por tenant** (token y storeId cifrados). Modo sandbox.

**Fase 4 – Métricas**
- Vistas/RPC SQL (ingresos por periodo, no-show, ocupación, retención, ticket promedio), filtros por fecha y exportación; ingresos desde `payments`.

**Fase 5 – Calidad y despliegue**
- Dividir `AdminPanel`/`SuperAdminPanel`, React Router, Storage para imágenes, tests (Vitest + Playwright), despliegue unificado (Vercel Functions o Node), recordatorios por correo/WhatsApp, LOPDP.

## 4.1 Estado de implementación (2026-11-28)
Decisiones tomadas: se mantiene Supabase (proyecto ReservaEC); la API Express sirve tanto en Node como en Vercel; se usa PayPhone por redirección, con credenciales por negocio y cobro configurable por servicio (ninguno, abono o total); se trabaja en este mismo repo.

| Fase | Estado | Dónde |
|---|---|---|
| 0 · Seguridad y base | ✅ Hecho | Migraciones 0002 y 0007, `server/`. Se eliminó `db.ts` de la raíz y el fallback local que daba superadmin por correo |
| 1 · Multi-tenant | ✅ Hecho | `business_members`, RLS por membresía, slugs reservados, plan/estado protegido |
| 2 · Agenda robusta | ✅ Hecho | Exclusión anti doble reserva, `get_available_slots`, `book_appointment`, `cancel_appointment`, descansos y feriados |
| 3 · PayPhone | ✅ Hecho | `server/lib/payphone.ts`, `server/routes/payments.ts`, `PaymentSettingsPanel`, `PaymentResult`, modo simulación |
| 4 · Métricas | ✅ Hecho | `business_metrics` y `platform_metrics`, `AnalyticsDashboard` |
| 5 · Calidad y despliegue | ✅ Parcial | Tests (Vitest), CI, Storage para imágenes, build en chunks, `api/index.ts`. Pendiente: dividir `AdminPanel` por completo, React Router, recordatorios por WhatsApp, cifrado/auditoría de fichas clínicas |
| Landing para negocios | ✅ Hecho | `/negocios`: autoregistro, planes, FAQ, leads (panel Súper Admin › Leads) |

Bugs corregidos además del plan:
- "Mis Reservas" pasaba el id del usuario como id de negocio y nunca mostraba citas.
- El panel de citas del admin pasaba los argumentos en orden incorrecto y no mostraba nada.
- Los filtros de fecha de las analíticas usaban un campo inexistente (`a.date`).
- Los ingresos globales siempre daban 0, y el Súper Admin sumaba un precio inventado de $30.
- El admin sin negocio caía en el primer negocio de la lista (fuga entre tenants).
- Un admin no podía vincular profesionales, porque el trigger de perfiles bloqueaba el cambio de rol.

## 5. Decisiones que necesito de ti (originales)
1. ¿Mantener Supabase o migrar a otro backend?
2. ¿Despliegue en Vercel (funciones serverless) o servidor Node propio?
3. ¿PayPhone: Cajita de Pagos (embebida) o Link de pago? ¿cada negocio usa sus propias credenciales?
4. ¿Reserva exige pago completo, abono o es opcional por servicio?
5. ¿El nuevo proyecto va en este repo (rama) o en un repositorio nuevo?
