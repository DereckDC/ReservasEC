# ReservasEC — Plataforma SaaS de reservas para negocios

Plataforma **multi-tenant** para negocios basados en citas (barberías, spas, clínicas, consultorios…):

- **Portal público** con catálogo y página propia por negocio (`/tu-negocio`) para reservar 24/7.
- **Pagos con PayPhone**: abono o pago total al reservar, con confirmación del lado del servidor.
- **Panel del negocio**: agenda, servicios, profesionales, fichas de clientes, reglas de agenda, equipo y pagos.
- **Métricas calculadas en la base de datos**: ingresos, ocupación, asistencia, horas pico, comparación con el periodo anterior.
- **Panel Súper Admin**: negocios, roles, categorías y leads de la landing.
- **Landing para dueños de locales** (`/negocios`) con autoregistro del negocio y formulario de contacto.

## Arquitectura

| Capa | Tecnología |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, Recharts, Motion |
| API | Express (`server/app.ts`), reutilizada en local (`server.ts`) y en Vercel (`api/index.ts`) |
| Base de datos y Auth | Supabase (PostgreSQL + RLS + RPC + Storage) |
| Pagos | PayPhone, botón de pago por redirección (Prepare → Confirm → Reverse) |

```
src/                  Frontend (componentes, src/lib/db.ts = capa de datos)
server/               API: env, lib (payphone, crypto, email, supabase), routes
api/index.ts          Función serverless de Vercel
supabase/migrations/  Migraciones SQL versionadas (fuente de verdad del esquema)
tests/                Pruebas unitarias (Vitest)
docs/                 Análisis y decisiones
```

### Multi-tenant y seguridad
- `business_members` (owner / admin / professional) define a qué negocio pertenece cada usuario; un usuario puede estar en varios.
- Toda la seguridad vive en **RLS** y en **RPC `SECURITY DEFINER`** con `search_path` fijo:
  - El registro siempre crea rol `client`. El superadmin solo se asigna por SQL (`select promote_superadmin('correo')`).
  - Los clientes **no** insertan ni modifican citas directamente: usan `book_appointment` y `cancel_appointment`.
  - Una restricción de exclusión (`appointments_no_overlap`) hace **imposible la doble reserva** del mismo profesional.
  - La tabla `business_payment_settings` no es accesible desde el navegador. El token de PayPhone se cifra con AES-256-GCM en el servidor.

### Flujo de pago (PayPhone)
1. `book_appointment` crea la cita. Si el servicio exige abono o pago total, la cita queda `awaiting_payment` y el horario se aparta N minutos.
2. `POST /api/payments/prepare` llama a PayPhone `Prepare` y redirige al formulario de PayPhone.
3. PayPhone vuelve a `/pago/resultado?id=…&clientTransactionId=…`.
4. `POST /api/payments/confirm` llama a `V2/Confirm` antes de 5 minutos, valida la transacción y el monto, y aplica el resultado de forma atómica e idempotente.
5. Reembolso desde el panel: `Reverse/Client` (PayPhone solo lo permite el mismo día).

El ambiente **Simulación** (`mock`) permite probar todo el flujo sin cobros reales. Solo está activo si `ALLOW_MOCK_PAYMENTS=true`.

### Facturación electrónica SRI y declaraciones
- **Facturas electrónicas**: XML v1.1.0, firma **XAdES-BES** con la firma `.p12` del dueño (cifrada en el servidor) y envío a los web services del SRI (recepción y autorización; pruebas: `celcer`, producción: `cel`).
- **Automático**: si se activa, al marcar una cita como *atendida* se emite la factura. La tarea diaria reintenta las facturas pendientes de autorización.
- **Comprador**: usa los datos de facturación del cliente (en *Mis Reservas*) o factura a *consumidor final*, hasta $50.
- **RIDE (PDF)** y XML descargables. El XML autorizado se envía por correo al comprador.
- **Declaraciones**: el SRI **no tiene una API pública para presentar el formulario 104**. ReservasEC calcula el IVA del periodo con las facturas autorizadas (casilleros 401/411/421 y 403/413), según el régimen: general mensual, RIMPE emprendedor semestral. Calcula el vencimiento con el 9.º dígito del RUC y envía recordatorios por correo. El dueño presenta la declaración en *SRI en línea* y la marca como presentada.
- Tarea diaria: en Node se ejecuta dentro del servidor cada 12 horas. En Vercel usa `vercel.json › crons` → `/api/cron/tax` y requiere `CRON_SECRET`.

Para probar con el SRI, configura en el panel **Facturación SRI** el RUC real, la razón social, la dirección y la firma `.p12`, con el ambiente en **Pruebas**. Cuando el SRI autorice las facturas de prueba, cambia a **Producción**.

### SEO
- **Meta por página en el servidor** (`server/seo.ts`). Cada URL llega al navegador o al bot con su propio título, descripción, canonical, `robots`, Open Graph y Twitter Card. Así, al compartir `/tu-negocio` en WhatsApp o Facebook aparece con su foto y descripción.
- **Datos estructurados (Schema.org)**:
  - Página de cada negocio: `BeautySalon`/`MedicalBusiness`/`LocalBusiness` con dirección, horario, rango de precios, catálogo de servicios, `ReserveAction` y valoración (solo si hay reseñas reales).
  - Inicio: `Organization`, `WebSite` e `ItemList`.
  - Landing: `SoftwareApplication` con planes y `FAQPage`.
- **Contenido inicial en el HTML** para bots que no ejecutan JavaScript. React lo reemplaza al cargar.
- **`/robots.txt` y `/sitemap.xml`** dinámicos, con imágenes. Las rutas privadas usan `noindex` y los slugs inexistentes responden **404**.
- **Rendimiento**: carga diferida de los paneles privados (la portada pasó de ~1,7 MB a ~675 KB de JS), fuentes con `preconnect`, `lang="es"`, favicon y manifest.
- En producción define `APP_URL` con el dominio real; se usa en el canonical y el sitemap. Para mejores vistas previas, cambia `DEFAULT_OG_IMAGE` en `src/content/landing.ts` por una imagen propia de 1200×630.

### Cuentas del negocio demo
Las cuentas `admin@barberiademo.ec` (dueño), `carlos@barberiademo.ec` y `andrea@barberiademo.ec` (profesionales) se crean sin contraseña. Para asignarla, el súper administrador entra a **Súper Admin › Gestión de Roles** y usa el botón **Contraseña** de cada usuario. Requiere `SUPABASE_SERVICE_ROLE_KEY` en el servidor.

## Puesta en marcha local

```bash
npm install
cp .env.example .env   # completa las variables
npm run dev            # http://localhost:3000
```

Variables clave (ver `.env.example`):
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`: públicas.
- `SUPABASE_SERVICE_ROLE_KEY`: **secreta**, solo para el servidor. Es necesaria para pagos, leads y correos.
- `PAYMENT_SECRETS_KEY`: 32 o más caracteres aleatorios para cifrar los tokens de PayPhone.
- `APP_URL`: URL pública. PayPhone la usa para volver a la app.

### Base de datos
Las migraciones están en `supabase/migrations/`:
- **Proyecto nuevo:** ejecútalas todas en orden en el SQL Editor.
- **Proyecto existente con el esquema v1:** empieza desde `…0002`. El archivo `0001` es el esquema original, como referencia.

| Migración | Contenido |
|---|---|
| 0002 | Seguridad y multi-tenant (`business_members`, guardias de rol, slugs, reseñas verificadas) |
| 0003 | Agenda robusta (TIME, estados, exclusión anti doble reserva, cierres, `get_available_slots`, `cancel_appointment`) |
| 0004 | Pagos PayPhone (`payments`, `business_payment_settings`, `book_appointment`, `apply_payment_result`) |
| 0005 | Métricas (`business_metrics`, `platform_metrics`) |
| 0006 | Autoregistro (`create_my_business`), `leads`, bucket `media` |
| 0007 | Endurecimiento de permisos (Security Advisor) |
| 0008 | Facturación electrónica SRI y declaraciones (`business_tax_settings`, `electronic_invoices`, `tax_declarations`, `tax_period_summary`) |
| 0009–0016 | Sucursales y planes, abonos y saldo, mapa, margen entre citas, cobro y vencimiento de planes |
| 0017 | Historial al quitar servicios o profesionales, saldo con IVA, privacidad de fichas y correos, recordatorios |

### Configurar PayPhone para un negocio
1. En **PayPhone Developer**, crea la aplicación de tipo WEB. Registra el dominio y la URL de respuesta `APP_URL/pago/resultado`.
2. Copia el **Token** y el **Store ID**. Usa el ambiente de PRUEBAS primero.
3. En el panel del negocio, ve a **Pagos PayPhone**. Pega el token, elige el ambiente, activa los cobros y define qué servicios piden abono o pago total.

## Scripts

| Comando | Descripción |
|---|---|
| `npm run dev` | Servidor Express + Vite en modo desarrollo |
| `npm run lint` | Chequeo de tipos (TypeScript) |
| `npm test` | Pruebas unitarias (Vitest) |
| `npm run build` | Build del frontend (`dist/`) y del servidor (`dist/server.cjs`) |
| `npm start` | Ejecuta el build de producción |

## Despliegue en Vercel
`vercel.json` sirve el SPA desde `dist/` y enruta `/api/*` a `api/index.ts`. Configura las mismas variables de entorno en Vercel y usa `ALLOW_MOCK_PAYMENTS=false` en producción.

## Licencia
MIT
