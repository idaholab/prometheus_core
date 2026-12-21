# syntax=docker/dockerfile:1

# ---- base (shared) ----
FROM node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb AS base
WORKDIR /app

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Install any custom CA certificates into the system trust store. "certs" is a
# named build context pointing at common/certs (passed by compose and CI); see
# common/certs/setup.sh for details
RUN --mount=type=bind,from=certs,target=/tmp/certs \
    sh /tmp/certs/setup.sh

ENV NODE_EXTRA_CA_CERTS=/etc/ssl/certs/ca-certificates.crt \
    NPM_CONFIG_cafile=/etc/ssl/certs/ca-certificates.crt

# ---- deps ----
FROM base AS deps
COPY frontend/package.json frontend/package-lock.json ./
# Installed as root (the npm cache mount is root's), then handed to the image's
# `node` user. The dev server writes its dependency cache to node_modules/.vite and
# compose may run it as the developer's own UID instead (see frontend-dev), so
# node_modules itself is writable by any UID. Only that directory: the server
# creates .vite in it and writes nothing inside the packages, so there is no -R
# and the packages keep their normal modes. In the same RUN so node_modules isn't
# stored twice.
RUN --mount=type=cache,id=prometheus-npm-cache,target=/root/.npm,sharing=locked \
    { npm ci --no-audit --no-fund --include=optional || \
      npm install --no-audit --no-fund --include=optional; } \
    && chown -R node:node /app \
    && chmod a+rwx /app/node_modules

# ---- dev ----
FROM deps AS dev
# No source COPY: docker-compose.yml bind-mounts ./frontend over /app (keeping the
# image's node_modules), so source edits never need an image rebuild
EXPOSE 5150
# HOME=/tmp: a developer UID with no passwd entry gets HOME=/, which npm can't write
# its logs and cache to. With a read-only root, /tmp must be writable (a tmpfs or
# a Kubernetes emptyDir); it can be noexec, since Rolldown loads its native
# binding from node_modules.
ENV HOST=0.0.0.0 \
    HOME=/tmp
# The node image's `node` user, by number (hadolint DL3066)
USER 1000:1000
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5150"]

# ---- dev-src (make cluster-dev) ----
# The dev stage plus the source, for a pod: it can't bind-mount ./frontend the way
# Compose does. Tilt then syncs edits into /app and Vite's HMR picks them up.
# --chown: the pod runs as 1000, and Tilt's sync has to overwrite these files and
# create new ones in the directories COPY makes, which would otherwise be root's.
FROM dev AS dev-src
COPY --chown=1000:1000 frontend/ ./

# ---- build (prod) ----
FROM deps AS build
# Only what `tsc && vite build` reads, so the README, nginx config and the like
# don't invalidate the bundle. Config first, then the sources that change most.
COPY frontend/tsconfig.json frontend/tsconfig.node.json frontend/vite.config.ts frontend/index.html ./
COPY frontend/public ./public
# tsc checks the dev-only viewer playground, whose cases import these samples.
# The app bundle does not use them, and the prod stage copies only dist/.
COPY frontend/e2e/samples ./e2e/samples
COPY frontend/src ./src
RUN npm run build

# ---- prod ----
# The unprivileged variant runs as UID 101 and keeps its pid and temp files in
# /tmp, so it works with a read-only root filesystem.
FROM nginx/nginx-unprivileged:1.31.10-alpine@sha256:0b6e0a5899ea3f5f9cb08ffa346501ffce05bc2e7b88f45e1289386667eaaf97 AS prod
# The nginx image renders /etc/nginx/templates/*.template at start, substituting
# ${BACKEND_UPSTREAM}. It renders into /tmp rather than conf.d/, which isn't
# writable with a read-only root (nginx would then start on the stock config,
# with no /api proxy or /healthz); conf.d/default.conf just includes the result.
ENV BACKEND_UPSTREAM=http://backend:8000 \
    NGINX_ENVSUBST_OUTPUT_DIR=/tmp
# --chown: COPY keeps the checkout's file mode (0600 under `umask 077`), and the
# entrypoint now reads this as UID 101, not root. Owned by 101 it's readable at any
# mode. Don't add --chmod: it also applies to the templates/ directory COPY creates,
# and 0644 there drops the execute bit, so nginx can't open the file at all.
COPY --chown=101:101 frontend/nginx/default.conf.template /etc/nginx/templates/default.conf.template
# Pin the user rather than inheriting the base image's, so a base bump can't
# change the UID the chart's runAsUser expects. 101 owns conf.d/, so the next
# step needs no root; if a base bump changes that, the build fails here.
USER 101:101
RUN echo 'include /tmp/default.conf;' > /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
