FROM node:24.19.0-alpine AS native-font
RUN npm install --prefix /font @fontsource/noto-sans-tc@5.3.0
FROM python:3.12.14-slim
COPY --from=ghcr.io/astral-sh/uv:0.12.19 /uv /uvx /bin/
COPY --from=native-font /font/node_modules/@fontsource/noto-sans-tc /opt/native-font
WORKDIR /srv
COPY apps/api /srv/apps/api
RUN uv sync --project /srv/apps/api --frozen --no-dev
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/playwright
RUN uv run --project /srv/apps/api --no-sync playwright install --with-deps chromium
WORKDIR /srv/apps/api
CMD ["uv", "run", "--no-sync", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--no-access-log"]
