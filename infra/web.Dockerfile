FROM node:24.19.0-alpine AS build
RUN npm install -g pnpm@11.25.0
WORKDIR /srv
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages ./packages
COPY apps/web ./apps/web
COPY apps/api/app/native_runtime.js apps/api/app/native_base.css ./apps/api/app/
RUN pnpm install --frozen-lockfile && pnpm --filter @lectern/web build
FROM nginx:1.28.2-alpine
COPY infra/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /srv/apps/web/dist /usr/share/nginx/html
