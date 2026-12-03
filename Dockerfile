# Stage 1: build the static PalmPlay frontend into /src/dist
FROM node:20-slim AS frontend
WORKDIR /src
ENV PUPPETEER_SKIP_DOWNLOAD=1 PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund
COPY index.html 404.html manus-routes.json .env.example ./
COPY scripts ./scripts
COPY pamplay-frontend ./pamplay-frontend
RUN npm run build

# Stage 2: FastAPI server (catalog proxy, events, TuneSort) + static files
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    STATIC_DIR=/app/dist PORT=3000
WORKDIR /app
COPY server/requirements.txt ./server/requirements.txt
RUN pip install -r server/requirements.txt
COPY server ./server
COPY --from=frontend /src/dist ./dist
EXPOSE 3000
CMD ["sh", "-c", "exec uvicorn --app-dir server tunesort.app:app --host 0.0.0.0 --port ${PORT:-3000} --proxy-headers --forwarded-allow-ips='*'"]
