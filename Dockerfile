# Imagen de producción en tres etapas. Los secretos NO entran en la imagen:
# se leen del entorno al arrancar (variables del servicio en Easypanel).
# El único argumento de build es GIT_SHA, para saber qué versión corre.

# 1. Dependencias (con compilador para better-sqlite3)
FROM node:20-alpine AS deps
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci

# 2. Build
FROM node:20-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_APP_URL se usa en el servidor (enlaces de correo, OAuth) y se lee en ejecución.
RUN npm run build

# 3. Ejecución: solo lo necesario, con usuario sin privilegios
FROM node:20-alpine AS run
WORKDIR /app
ARG GIT_SHA=dev
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 GIT_SHA=$GIT_SHA
RUN apk add --no-cache tini su-exec && npm i -g tsx@4 && mkdir -p /data && chown node:node /data
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Scripts de operación (restaurar, módulos, contraseñas) con el código que usan.
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/server ./server
COPY --from=build --chown=node:node /app/tsconfig.json ./tsconfig.json
COPY scripts/docker-entrypoint.sh /usr/local/bin/entrypoint
RUN chmod 755 /usr/local/bin/entrypoint
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
# El volumen /data puede venir de la imagen antigua (de root): el arranque lo
# pasa al usuario node y suelta los privilegios antes de lanzar la app.
ENTRYPOINT ["/sbin/tini", "--", "entrypoint"]
CMD ["node", "server.js"]
