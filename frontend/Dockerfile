# syntax=docker/dockerfile:1.7
# Build the SPA, then serve it from an UNPRIVILEGED nginx with strict headers.
# Build context = repository root (needs the workspace lockfile).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY frontend/package.json frontend/
# Optional corporate-proxy CA, mounted as a build secret (never stored in a layer).
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -s /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi \
 && npm ci --workspace frontend --include-workspace-root=false --ignore-scripts
COPY frontend frontend
RUN npm run build -w frontend

FROM nginxinc/nginx-unprivileged:1.29-alpine AS runtime
ENV API_UPSTREAM=api-gateway:8080 \
    TRUSTED_PROXY_CIDR=10.0.0.0/8
USER root
# Read-only root FS: rendered config goes to /tmp (writable tmpfs) via a symlink.
RUN rm -rf /etc/nginx/conf.d && ln -s /tmp/conf.d /etc/nginx/conf.d && mkdir -p /etc/nginx/snippets \
 && printf '#!/bin/sh\nmkdir -p /tmp/conf.d\n' > /docker-entrypoint.d/05-tmp-confd.sh && chmod 755 /docker-entrypoint.d/05-tmp-confd.sh
COPY frontend/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY frontend/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/frontend/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
