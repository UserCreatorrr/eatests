# Plan para llevar Marginbite a producción

Escrito el 2026-12-13 tras auditar la rama `rebuild/v2` (commit 3361ba0 + interruptor de módulos).
Lo ejecuta otro modelo. Cada fase se entrega sola: commit, tests, build y despliegue.

## Reglas para quien lo ejecute

- Rama de trabajo: `rebuild/v2`. No pushear a `master` sin permiso de Pablo.
- Arquitectura: `app/api` (rutas finas con `route()`) → `server/services` → `server/domain` → `server/db`. Nada de SQL en rutas ni lógica en páginas.
- Cambios de esquema: migración nueva en `server/db/migrations` (nunca editar una aplicada).
- Antes de cada commit: `npx tsc --noEmit`, `npx vitest run`, `npx next build`. Todo servicio nuevo lleva test.
- Despliegue: `scripts/easypanel.sh deploy` (leer `docs/DESPLIEGUE.md`). Copia de la BD antes de cualquier cambio de datos en producción.
- Borrados en producción: solo con confirmación de Pablo en lenguaje llano.
- No teclear contraseñas reales ni imprimir secretos.
- Textos de la app en español, sin la raya larga.
- NO construir hasta que el cliente pague: receta por foto o texto con IA, precio por canal, stock mínimo y máximo.
- Sin informes largos a Pablo: al acabar cada fase, 5 líneas con lo hecho y lo que tiene que hacer él.

## Lo que Pablo tiene que dar (una sola vez)

1. Cuenta de envío de correo (Resend o SMTP) con el dominio verificado. Variables `EMAIL_FROM`, `RESEND_API_KEY` o `SMTP_URL`.
2. Destino de las copias fuera del servidor (bucket S3 compatible: Backblaze B2, Cloudflare R2 o similar). Variables `BACKUP_S3_*`.
3. Textos legales (o visto bueno a una plantilla): privacidad, términos, cookies.
4. Decidir: registro abierto o solo por invitación. Por defecto este plan asume **solo por invitación**.

## Fase 0. Bloqueantes de seguridad y datos

Nada de lo demás se entrega sin esto.

1. **Gmail por organización.** Hoy el token vive en `app_settings` (global): la cuenta de un cliente envía los pedidos de todos (`server/services/messaging.ts:14-30,46-48`, `app/api/messaging/email/callback/route.ts:13`).
   - Migración: tabla `org_integrations (org_id, kind, data_enc, updated_at)`. Mover el token actual a la organización que lo conectó (comprobar con Pablo cuál es) y borrarlo de `app_settings`.
   - `gmailTransport` recibe `ctx`. `status`, `auth` y `callback` por organización.
   - Añadir `state` firmado al OAuth de Gmail y al de login con Google (`app/api/auth/google/route.ts`), y validarlo en los callbacks.
   - Test: dos organizaciones, una conecta, la otra sigue sin conectar.
2. **Login con Google seguro.** Exigir `verified_email` y no enlazar con una cuenta de contraseña existente sin que el usuario esté logueado (`server/services/auth.ts:94-96`).
3. **Copias automáticas.** Hoy solo hay un endpoint manual que además falla con el curl documentado (el middleware lo bloquea).
   - Servicio `server/services/backup.ts`: `db.backup()` a `/data/backups/AAAA-MM-DD.db`, compresión, subida al bucket, retención 14 diarias + 8 semanales.
   - Lanzado por el planificador de la Fase 2 (hasta entonces, cron del host llamando al endpoint).
   - Arreglar `/api/admin/backup`: público en middleware, comparación con `timingSafeEqual`, respuesta en streaming.
   - `scripts/restore.ts` y prueba real de restauración documentada en `docs/DESPLIEGUE.md`.
   - Copia automática antes de aplicar migraciones al arrancar.
4. **Roles.** Solo hay 2 comprobaciones de rol en toda la app.
   - Opción `role` en `route()` (mínimo requerido). Regla: `staff` lee y registra (albaranes, merma, recuentos); `manager` además edita catálogo y valida; `owner` además borra, fusiona, gestiona usuarios e integraciones.
   - Aplicarla a todos los DELETE, fusiones, validaciones e integraciones. Tests por rol.
5. **Cabeceras y CSRF.** `headers()` en `next.config.js`: HSTS, `X-Frame-Options: DENY`, `X-Content-Type-Options`, `Referrer-Policy`, CSP razonable. En `route()`: rechazar métodos de escritura cuyo `Origin` no sea el propio y exigir `Content-Type: application/json`.
6. **Secretos fuera de la imagen.** El `Dockerfile` los mete como ARG y ENV. Pasar a variables solo en ejecución. Imagen multi etapa, `output: 'standalone'`, usuario sin privilegios, `HEALTHCHECK`, `node server.js` como proceso principal, `GIT_SHA` como único ARG.
7. **Validación de entorno al arrancar.** `server/env.ts` con zod: en producción, sin `JWT_SECRET`, `APP_SECRET`, `ADMIN_SECRET` y `DB_PATH` no arranca; el resto avisa en el log qué función queda apagada. `instrumentation.ts` lo ejecuta y abre la BD (migraciones al arrancar, no en la primera petición).
8. **Límites.** Tope global de cuerpo, tope de filas en importaciones, solo `image/*` y `application/pdf` en `storeImage`, límite de peticiones en `onboarding/*`, `recipes/import/*` y herramientas del asistente. Limitador persistente en SQLite (tabla `rate_limits`) y `clientIp` fiable detrás del proxy de Easypanel.
9. **Limpieza de restos.** Quitar `/api/ingest`, `/icons` y `/manifest` muertos del middleware, `lib/fechas.ts`, carpeta vacía `app/api/whatsapp/webhook`, y sacar del repo `PRESUPUESTO_Pendiente_2026-09.md` y `PROPUESTA_Importador_Recetarios_Excel.md` (moverlos fuera, son documentos comerciales).

## Fase 1. Cuentas y correo

1. **Envío de correo del sistema.** `server/adapters/mailer.ts` con interfaz única (`send({to, subject, html, text})`), implementación Resend o SMTP y un falso para tests. Plantilla base con la marca.
2. **Bandeja de salida.** Tabla `outbox (id, org_id, channel, to, subject, payload_json, status, attempts, last_error, created_at, sent_at)`. Todo envío (correo, WhatsApp, push) pasa por ella, con reintentos. Pantalla sencilla "Mensajes enviados" en Perfil.
3. **Recuperar contraseña.** Tabla `auth_tokens (hash, user_id, kind, expires_at, used_at)`. Rutas `forgot` y `reset`, páginas `/recuperar` y `/restablecer`. Al cambiarla se revocan todas las sesiones. Respuesta idéntica exista o no el correo.
4. **Verificación de correo** al registrarse (mismo mecanismo de tokens). Aviso en el panel hasta verificar.
5. **Cambiar contraseña** estando dentro y **cerrar sesión en todos los dispositivos** de verdad (hoy el botón de `perfil/page.tsx:37` solo cierra la actual). Limpieza diaria de sesiones caducadas.
6. **Equipo.** Invitar por correo con rol, lista de miembros, cambiar rol, quitar miembro. Pantalla `/dashboard/perfil/equipo`. Selector de organización si el usuario pertenece a varias.
7. **Registro solo por invitación** (variable `OPEN_REGISTRATION=false` por defecto). Alta de clientes desde el panel de administración de la Fase 5.
8. **Derechos RGPD.** Exportar todos los datos de la organización (ZIP con CSV) y borrar la cuenta con confirmación por correo y 7 días de gracia.

## Fase 2. Sistemas de comunicación

Hoy nada se envía solo: no hay planificador.

1. **Planificador.** `server/jobs`: tabla `jobs_runs (job, period_key, started_at, finished_at, ok, detail)` para que cada trabajo corra una sola vez por periodo. Bucle en `instrumentation.ts` cada minuto (un único contenedor). Trabajos: copias, informe diario, generación de avisos, limpieza de sesiones y de la bandeja de salida.
2. **Informe diario por correo.** Plantilla HTML del brief (`server/services/reports.ts`), envío a `report_recipients` a la hora que elija cada organización (zona horaria `Europe/Madrid` por defecto). Pantalla para gestionar destinatarios (la API existe, la pantalla no). Índice único `(org_id, location_id, date)` en `report_briefs` y dejar de escribir en el GET.
3. **Avisos sin tener la app abierta.** `generateFromAlerts` corre en el planificador para todos los usuarios de cada organización, no solo cuando alguien abre la campana. Preferencias por usuario: qué avisos, por qué canal (app, push, correo).
4. **Push.** Arreglar `public/sw.js` (nombre e icono antiguos), añadir `manifest.webmanifest` e iconos reales, pedir permiso solo cuando el usuario pulse "activar avisos".
5. **Pedidos a proveedor.**
   - Fallo real: enviar desde el detalle crea un pedido duplicado (`compras/pedidos/[id]/page.tsx:54`, `KitchenChat.tsx:379,1541`). Nueva ruta `POST /api/orders/:id/send` que envía el existente; `orders/send` queda para "crear y enviar".
   - PDF del pedido adjunto (generado en servidor con `pdf-lib`).
   - Remitente: Gmail de la organización si está conectado; si no, el correo del sistema con `Reply-To` del usuario.
   - Reenviar y ver el estado de envío en el pedido (lee de la bandeja de salida).
6. **WhatsApp.** Instancia de Evolution por organización (guardada en `org_integrations`), con pantalla para conectar por QR. Webhook de entrada público con verificación de clave: guarda estado de entrega y la respuesta del proveedor en el pedido. Si la organización no tiene instancia, se ofrece el enlace `wa.me` y se registra igual.
7. **Asistente.** Error claro si falta `OPENAI_API_KEY` (hoy da 500 genérico). Tabla `ai_usage (org_id, day, kind, tokens_in, tokens_out)` y tope mensual por organización configurable. Arreglar el "compartir informe semanal" que imprime `undefined` (`KitchenChat.tsx:1723`).

## Fase 3. Migración desde cualquier plataforma

Hoy no hay importador de tSpoonLab (el de n8n desapareció con la v1) y solo se importan recetas en Excel y turnos en CSV.

**Un único motor de importación** en `server/services/import/`, con cinco pasos iguales para todo:

1. **Leer.** CSV, TSV, XLSX y XLS en servidor (dependencia `xlsx` en `package.json`, fuera el script del CDN), todas las hojas. PDF e imagen pasan por visión. JSON tal cual. Resultado: tablas `{hoja, filas[][]}`.
2. **Reconocer.** Para cada tabla: a qué entidad corresponde y qué columna es qué campo. Primero diccionario de sinónimos (es, ca, en) por entidad; si la confianza es baja, una llamada a la IA con las cabeceras y 5 filas de muestra. El resultado es un mapeo editable.
3. **Normalizar y validar.** Unidades al vocabulario cerrado (`server/domain/units`), números en formato europeo, fechas, precios a unidad base. Cada fila queda como válida, con aviso o con error explicado.
4. **Vista previa.** Qué se crea, qué se actualiza y qué se salta, con totales. No escribe nada.
5. **Aplicar.** Una transacción por lote, con modo "crear y actualizar" (por código, NIF o nombre normalizado), nunca aborta todo por un duplicado. Tabla `import_batches` con el informe y la posibilidad de **deshacer** el lote mientras nada dependa de él.

**Entidades**, en este orden por dependencias: proveedores (con correo y teléfono), almacenes, ingredientes (con proveedor, unidad, coste, IVA, almacén), tarifas de proveedor, recetas y subrecetas con sus líneas, empleados, turnos, ventas por franja, ventas por plato (alimenta el consumo teórico), stock inicial, facturas y albaranes históricos.

**Perfiles de plataforma** (`server/services/import/profiles/`): un perfil es solo un diccionario de nombres de hoja y columna y alguna regla. Empezar con `tspoonlab` (usar las columnas `codi`, `descr`, `defecte` que mapeaba `server/legacy/migrate-v1.ts`), `excel-ficha-tecnica` (el importador actual de recetas pasa a ser un perfil) y `generico`. Añadir Gstock, Yurest o un TPV es añadir un fichero.

**Pantalla única** `/dashboard/importar`: soltar uno o varios ficheros, ver qué ha reconocido, corregir el mapeo, vista previa, aplicar, historial de lotes. El onboarding y las pantallas actuales de importar recetas y turnos enlazan aquí.

**Arreglos de paso:** el aviso de receta duplicada dice lo contrario de lo que hace (`recipe-import.ts:52`), la importación de turnos nunca actualiza filas corregidas ni crea empleados, el escaneo acepta PDF y varias páginas.

Tests con ficheros de ejemplo reales en `tests/fixtures/import/` (uno por perfil) y test de deshacer.

## Fase 4. Operación

1. **Errores y registros.** Logger estructurado (JSON, con `request_id`, organización y ruta), Sentry opcional por variable. Página de estado mínima en el panel de administración (últimos errores, trabajos, copias).
2. **CI.** `.github/workflows/ci.yml`: tipos, tests y build en cada push. Sin verde no se despliega.
3. **Pruebas de extremo a extremo** con Playwright sobre una BD de ejemplo: alta, importar, escanear, validar albarán, receta, pedido y envío (con transporte falso), informe.
4. **Imágenes fuera de SQLite.** Guardarlas en `/data/files` con ruta en la BD (migración que las saca). Reduce la BD y las copias.
5. **Rendimiento.** Índices revisados con `EXPLAIN` en los listados grandes, paginación en listados sin límite.
6. **Documentación corta.** `docs/DESPLIEGUE.md` y `docs/OPERACION.md` al día: variables, copias, restaurar, dar de alta un cliente, activar un módulo.

## Fase 5. Producto listo para vender

1. **Panel de administración** (solo para Pablo, protegido por rol de plataforma): organizaciones, usuarios, módulos activos por organización (hoy solo por `scripts/set-module.ts`), plan y notas, uso de IA, entrar como soporte con registro en auditoría.
2. **Planes sin pasarela.** Columnas `plan`, `status` y `trial_ends_at` en `organizations`. Una cuenta suspendida entra en solo lectura. El cobro sigue siendo por factura; Stripe queda para después.
3. **Módulos contratables.** Ampliar `server/services/modules.ts` (hoy solo `inventory`) a los bloques que se venden: labor, productividad, asistente, mensajería. Mismo patrón: opción `module` en `route()` y `useModules()` en el frontend.
4. **Páginas legales** `/legal/privacidad`, `/legal/terminos`, `/legal/cookies`, casilla de aceptación en el alta y aviso de cookies.
5. **Páginas básicas.** Portada en `/` para quien no ha entrado, `not-found.tsx`, `error.tsx`, `loading.tsx`, favicon e iconos que existan de verdad.
6. **Móvil.** Menú lateral como cajón por debajo de 900 px, tablas con desplazamiento horizontal, formularios a una columna. Prioridad: escaneo, albaranes, merma y recuento, que se usan de pie en cocina.
7. **Primer uso.** Tras el alta, ir al asistente de inicio en vez de al panel vacío. Estados vacíos con el componente `EmptyState` en todas las pantallas.
8. **Partir `components/KitchenChat.tsx`** (2.910 líneas) en piezas, sin cambiar comportamiento.

## Fase 6. Lo presupuestado y pendiente de cobro

Solo cuando Pablo confirme el pago.

- Ficha de receta por foto o texto con IA (130 €).
- Precio por canal (200 €).
- Inventario: stock mínimo y máximo y aviso de reposición (dentro de la partida de 650 €). El resto del inventario ya está hecho y se activa por cuenta con `scripts/set-module.ts`.

## Orden y criterio de hecho

Orden: 0 → 1 → 2 → 3 → 4 → 5. La 3 puede adelantarse a la 2 si un cliente necesita migrar ya.

Está hecho cuando: un cliente nuevo recibe una invitación, entra, importa sus datos desde su plataforma anterior sin ayuda, recibe su informe diario por correo, envía un pedido con PDF a un proveedor, y Pablo puede restaurar la copia de anoche en menos de 15 minutos.
