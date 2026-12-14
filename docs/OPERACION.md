# Operación de Marginbite

Manual corto para el día a día en producción. Despliegue y variables: ver `DESPLIEGUE.md`.

## Dónde vive

- Easypanel, servicio `marginbites`, rama `rebuild/v2`.
- BD: `/data/marginbite-v2.db` (volumen persistente). Copias: `/data/backups/`.
- `GET /api/health` devuelve `{ ok, schema, version }`. `version` es el commit desplegado.
- Desplegar desde el portátil: `bash scripts/easypanel.sh deploy` (la llamada tarda más de 2 min y curl puede dar timeout, pero el deploy se lanza igual).

## Variables nuevas (además de las de DESPLIEGUE.md)

- `RESEND_API_KEY`, `EMAIL_FROM`: correo (invitaciones, recuperar contraseña, informe diario, pedidos). `EMAIL_FROM` tiene que ser de un dominio verificado en Resend.
- `AUTO_SEND_ENABLED=true`: activa los envíos automáticos (informe diario, avisos por correo). Por defecto apagado. Encenderlo solo con el OK de Pablo.
- `OPEN_REGISTRATION=true`: cualquiera puede crear cuenta. Si no, solo con invitación.
- `BACKUP_S3_ENDPOINT`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY` (y opcionales `BACKUP_S3_REGION`, `BACKUP_S3_PREFIX`): sube cada copia nocturna fuera del servidor.
- `AI_MONTHLY_TOKENS`: tope mensual de IA por organización.
- `SCHEDULER_DISABLED=true`: apaga los trabajos automáticos (solo para depurar).

## Trabajos automáticos

- Cada minuto: bandeja de salida (reintenta correos y WhatsApp fallidos).
- Cada 5 min: informe diario a la hora que elige cada cocina (solo con `AUTO_SEND_ENABLED`).
- Cada hora: avisos (precios, mermas, stock).
- 03:00: copia de la BD. Guarda 14 diarias y 8 semanales.
- 04:00: limpieza de sesiones, tokens, bandeja e historial; borra del todo las cuentas dadas de baja hace más de 7 días.

## Copias y restaurar (menos de 15 min)

1. Entrar al servidor y al contenedor:
   `ssh -i ~/.ssh/marginbite_vps root@72.62.237.66` y luego `docker exec -it $(docker ps -qf name=marginbites_marginbites) sh`
2. Ver copias: `ls -lh /data/backups/`
3. Restaurar: `npx tsx scripts/restore.ts /data/backups/<copia>.db.gz`
   Guarda antes la BD actual como `pre-restore`.
4. Reiniciar el servicio en Easypanel y comprobar `/api/health`.

Copia manual en cualquier momento:
`curl -H "Authorization: Bearer $ADMIN_SECRET" https://<host>/api/admin/backup -o copia.db`

## Dar de alta un cliente

1. Con `OPEN_REGISTRATION` apagado: crear la cuenta del dueño o pedirle que se registre con una invitación.
2. El dueño invita a su equipo desde Perfil > Equipo (roles: dueño, encargado, personal).
3. El cliente sube sus datos en "Importar datos": Excel, CSV, PDF o fotos. Reconoce exportaciones de tSpoonLab, proveedores, escandallos, cuadrantes y ventas. Todo importe se puede deshacer desde el historial de la misma página.
4. En Perfil conecta su Gmail y su WhatsApp para enviar pedidos, y elige la hora del informe diario.

## Activar un módulo

Dentro del contenedor:
`npx tsx scripts/set-module.ts /data/marginbite-v2.db <email del dueño> inventory on`

## Cambiar una contraseña

`npx tsx scripts/set-password.ts /data/marginbite-v2.db <email> <contraseña nueva>` (revoca sus sesiones).

## Si algo falla

- Logs: Easypanel > servicio > Logs. Al arrancar debe salir "BD lista" y "planificador en marcha".
- Correos que no llegan: Perfil > Bandeja de salida muestra el estado y el error de cada envío.
- Antes de cada migración de BD la app guarda sola una copia `pre-migracion-*` en `/data/backups/`.
