# Guía de pruebas – ReservasEC multisucursal

Todas las pruebas se hacen en **https://reservas-ec.vercel.app** cuando esté publicado el código nuevo.
Usa una ventana de incógnito distinta (o un navegador distinto) para cada cuenta, así puedes tener dos sesiones abiertas a la vez.

## Cuentas (ya vinculadas en la base)

| Cuenta | Rol | Qué tiene |
|---|---|---|
| adminbarberia@gmail.com (juan demo) | Dueño de Barbería Demo | Todo el negocio |
| adminnorte@gmail.com (pedro demo) | Administrador de sucursal | Solo sucursal **Norte** |
| carlosprofesional@gmail.com (carlos demo) | Profesional | Ficha **Carlos Mendoza** (solo trabaja en Principal) |
| andraprofesional@gmail.com (andrea demo) | Profesional | Ficha **Andrea Torres** (Principal mar–jue, Norte vie–dom) |
| andrescliente@gmail.com (andres demo) | Cliente A | — |
| josecliente@gmail.com (jose demo) | Cliente B | — |
| daniel@gmail.com (daniel dueño) | Cliente por ahora | Creará su propio negocio |
| Tu cuenta de súper administrador | Súper admin | Todos los negocios |

Marca cada paso con ✅ o ❌ y, si falla, anota qué salió y una captura.

---

## 0. Antes de empezar (una sola vez)

### 0.1 Variables en Vercel
Vercel → proyecto **reservas-ec** → *Settings* → *Environment Variables* → agrega (entorno *Production*):

| Variable | Valor |
|---|---|
| `APP_URL` | `https://reservas-ec.vercel.app` (sin barra al final) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → *Project Settings* → *API Keys* → clave `service_role` / secret |
| `PAYMENT_SECRETS_KEY` | Una frase aleatoria de **mínimo 32 caracteres** (inventada por ti; guárdala, si se pierde hay que volver a pegar los tokens) |
| `CRON_SECRET` | Otra frase aleatoria cualquiera |
| `ALLOW_MOCK_PAYMENTS` | `true` **solo mientras pruebas** (habilita el modo “Simulación” de pagos). Bórrala al salir a producción |

Después: *Deployments* → último deploy → *Redeploy* (las variables solo se aplican en un deploy nuevo).

### 0.2 PayPhone Developer (tu aplicación de pruebas)
1. En la aplicación de PayPhone Developer cambia:
   - **Dominio web:** `https://reservas-ec.vercel.app`
   - **Url de respuesta:** `https://reservas-ec.vercel.app/pago/respuesta`
2. ReservasEC solo necesita el **Token** (pestaña *Credenciales*). El **Store ID** es opcional: déjalo vacío si tu PayPhone no lo muestra. Los campos *Id Cliente*, *Clave secreta* y *Contraseña de codificación* no se usan.
3. No envíes esos valores por chat: los pegas tú en el panel (paso 3.1).

### 0.3 SRI (opcional, para probar facturación)
Ten a mano: archivo de firma `.p12`, su contraseña y el RUC al que pertenece la firma.

---

## 1. Súper administrador

1. Entra con tu cuenta de súper admin → menú lateral → **Súper Admin** → tarjeta **Barbería Demo**.
2. Verifica en *Suscripción*: Plan **Premium**, Estado **Activo**, “Pagado hasta” dentro de un año.
3. En **Gestión de Roles** verifica que aparezcan juan (admin), pedro (admin de sucursal), carlos y andrea (profesional).
4. **No cambies nada todavía**: el negocio de Daniel lo usaremos en la sección 7.

---

## 2. Dueño – juan (adminbarberia@gmail.com)

### 2.1 Sucursales
1. Menú → **Sucursales**.
2. Debe decir **“2 de 5 sucursales activas · Plan Premium”** y listar *Principal* (SRI 001-001) y *Norte* (SRI 002-001).
3. Clic en **Nueva sucursal** → crea “Sur” (dirección y teléfono cualquiera; SRI estab `003`, pto `001`) → Guardar. Debe salir 3 de 5.
4. En la tabla **Servicios por sucursal**, desmarca un servicio en “Sur” y pon un precio distinto a otro. Guardar.
5. Abre `https://reservas-ec.vercel.app/barberia-demo/sur` → el servicio desmarcado no debe aparecer y el otro debe mostrar el precio nuevo.
6. Vuelve a Sucursales → desactiva “Sur” → la página `/barberia-demo/sur` ya no debe ofrecerla.

### 2.2 Profesionales y horarios por sucursal
1. Menú → **Profesionales** → abre **Andrea Torres**.
2. En su horario debe verse: martes–jueves en Principal, viernes–domingo en Norte.
3. Cambia el sábado a Principal, guarda; abre `/barberia-demo/norte`, elige Andrea y un sábado → **no debe haber horas**. En `/barberia-demo` (Principal) el sábado sí. Devuélvelo a Norte.
4. Crea un profesional nuevo (“Prueba Uno”) con horario lunes en Principal. Debe guardarse sin error (Premium = ilimitados). Luego elimínalo o desactívalo.

### 2.3 Equipo y feriados
1. Menú → **Agenda & Equipo**.
2. En *Equipo* deben estar pedro (Admin. de sucursal – Norte), carlos y andrea.
3. En *Cierres / feriados* agrega un cierre **solo para Norte** en una fecha próxima → en `/barberia-demo/norte` esa fecha no debe tener horas; en Principal sí.
4. Agrega otro cierre para **Todas las sucursales** → ninguna sucursal tiene horas ese día. Borra ambos al terminar.

### 2.4 Métricas
Menú → **Métricas**: prueba el filtro por sucursal y verifica que los totales cambien (después de las reservas de la sección 4 tendrá datos).

---

## 3. Pagos (juan)

### 3.1 Configurar
1. Menú → **Pagos PayPhone**.
2. Opción A – sin PayPhone real: Ambiente **Simulación**, marca **Activar cobros**, define abono (por ejemplo 50 %). Guardar.
3. Opción B – PayPhone de prueba: Ambiente **Pruebas/Sandbox**, pega el **Token** (Store ID vacío), marca **Activar cobros**. Guardar. El token debe quedar como “•••••••• (guardado y cifrado)”.
   - Si aparece “El servidor no tiene PAYMENT_SECRETS_KEY”, falta el paso 0.1.

### 3.2 Pagar (como Cliente A, ver 4.2)
- En la pantalla de PayPhone usa las tarjetas de prueba que te da PayPhone Developer.
- Al volver a `…/pago/respuesta` la cita debe quedar **Confirmada** y en *Pagos PayPhone* debe aparecer el pago.
- Cierra la pestaña de PayPhone sin pagar en otra reserva → tras el tiempo configurado el horario debe liberarse.
- **Reembolso:** en la lista de pagos → *Reembolsar* (solo funciona el mismo día) → la cita pasa a cancelada.

---

## 4. Clientes – andres y jose

### 4.1 Elegir sucursal
1. Cliente A abre `https://reservas-ec.vercel.app/barberia-demo`.
2. Debe ver el selector **Principal / Norte**; al elegir Norte la URL cambia a `/barberia-demo/norte` y cambian dirección y teléfono.
3. *Tratamiento Capilar Detox*: $25 en Principal, **$30 en Norte**.
4. En Norte, **Carlos no debe aparecer** (solo trabaja en Principal).

### 4.2 Reservar
1. Cliente A: Norte → Tratamiento Capilar → Andrea → un **viernes** → una hora → Reservar (y pagar si activaste cobros).
2. Debe llegar la confirmación y la cita aparece en **Mis citas** con “· Norte”.

### 4.3 No hay doble reserva
1. Abre a la vez Cliente A y Cliente B en dos ventanas, misma sucursal, mismo profesional, mismo día y **misma hora**.
2. Pulsa Reservar casi al mismo tiempo → **solo uno** debe lograrlo; el otro recibe un aviso de horario ocupado.
3. Andrea tampoco puede tener dos citas a la misma hora en distintas sucursales: reserva un martes 10:00 en Principal y comprueba que en Norte no exista esa hora (Andrea no trabaja ese día en Norte de todos modos).

### 4.4 Cancelar
Cliente A → **Mis citas** → *Cancelar* una cita lejana (debe permitirlo) y una dentro del plazo mínimo (no debe permitirlo).

---

## 5. Administrador de sucursal – pedro (adminnorte@gmail.com)

1. Al entrar debe ver **“Panel de Sucursal”**.
2. El menú **solo** muestra: Métricas, Citas, Profesionales y **Feriados**. No debe ver Servicios, Perfil, Sucursales, Pagos ni Facturación.
3. En **Citas** solo aparecen citas de **Norte** (la de Cliente A del viernes sí; las de Principal no).
4. Crea una cita manual → solo puede elegir Norte.
5. En **Feriados** solo puede crear cierres para Norte; no ve reglas ni equipo.
6. Intenta abrir directamente otras pestañas (por ejemplo volviendo atrás en el navegador): siempre debe regresar a Citas.

---

## 6. Profesionales – carlos y andrea

1. Carlos entra → ve **solo sus citas** (Principal). No ve las de Andrea.
2. Andrea entra → ve sus citas de **ambas sucursales**, cada una con su sucursal.
3. Ninguno de los dos debe poder abrir Servicios, Sucursales, Pagos ni Facturación.

---

## 7. Dueño nuevo – daniel (daniel@gmail.com): prueba y límites

### 7.1 Alta propia
1. Daniel entra → abre `https://reservas-ec.vercel.app/negocios` → **Probar 15 días gratis**.
2. Completa el asistente (nombre “Spa Daniel”, servicios, un profesional).
3. Debe ver un aviso de **prueba con 15 días restantes** y su página pública debe funcionar.
4. Durante la prueba tiene límites del plan Profesional: puede crear una 2.ª sucursal; la 3.ª debe mostrar el aviso de límite y el botón de WhatsApp.

### 7.2 Límites del plan Esencial (con súper admin)
1. Súper admin → **Spa Daniel** → Plan **Esencial**, Estado **Activo**, “Pagado hasta” **+1 mes** → *Guardar suscripción*.
2. Daniel: crea profesionales hasta tener **3** → el **4.º debe ser rechazado** con mensaje de límite.
3. Súper admin → “Profesionales adicionales” = **1** → Guardar.
4. Daniel: ahora el 4.º sí se puede crear; el 5.º vuelve a ser rechazado.
5. Daniel no debe poder activar **Pagos PayPhone** (Esencial no incluye cobros) y no debe poder crear una 2.ª sucursal.

### 7.3 Fin de la prueba / falta de pago
1. Súper admin → Spa Daniel → Estado **En prueba** con *Fin de la prueba* = **ayer** → Guardar.
2. Daniel ve el aviso de prueba vencida; su página pública **ya no acepta reservas**, pero sus datos siguen ahí.
3. Repite con Estado **Pago pendiente** y luego **Cancelado** → mismo comportamiento.
4. Vuelve a **Activo** → la página acepta reservas otra vez.

---

## 8. Facturación SRI (si tienes la firma de pruebas)

1. juan → **Facturación SRI** → sube el `.p12`, escribe su contraseña, RUC y razón social; Ambiente **Pruebas**. Guardar.
2. Cada sucursal emite con su propio establecimiento: Principal 001-001, Norte 002-001 (se cambian en **Sucursales**).
3. Marca como atendida la cita de Norte del paso 4.2 → **Emitir factura** → el número debe empezar por **002-001-**.
4. Haz lo mismo con una cita de Principal → **001-001-**.
5. El estado debe pasar a *Autorizada* (o mostrar el motivo del SRI si rechaza).
6. Revisa en Facturación el resumen de IVA del mes.

---

## 9. Landing

1. `https://reservas-ec.vercel.app/negocios` en celular y en computadora.
2. Planes: Esencial 3 profesionales, Profesional 8, Premium ilimitados; los dos primeros muestran “Profesional adicional: +$5/mes”.
3. La tarjeta “Ingresos del mes” del ejemplo no debe salirse del recuadro en ningún ancho.
4. FAQ “¿Y si necesito más profesionales?” presente.

---

## Al terminar
- Borra `ALLOW_MOCK_PAYMENTS` en Vercel y vuelve a desplegar.
- Devuelve el ambiente de PayPhone y SRI a **Producción** solo con credenciales reales.
- Avísame los ❌ con capturas.
