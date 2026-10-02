FROM python:3.12.14-slim
COPY --from=ghcr.io/astral-sh/uv:0.12.19 /uv /uvx /bin/
WORKDIR /srv
COPY apps/api /srv/apps/api
RUN uv sync --project /srv/apps/api --frozen --no-dev
WORKDIR /srv/apps/api
CMD ["uv", "run", "--no-sync", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
