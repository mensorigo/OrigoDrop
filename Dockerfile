FROM node:20-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ARG VITE_APP_VERSION=v1.2.16
ARG VITE_GITHUB_URL=https://github.com/mensorigo/OrigoDrop
ARG VITE_FEEDBACK_URL=https://github.com/mensorigo/OrigoDrop/issues
ARG VITE_ENABLE_LAN_DISCOVERY=false
ENV VITE_APP_VERSION=$VITE_APP_VERSION
ENV VITE_GITHUB_URL=$VITE_GITHUB_URL
ENV VITE_FEEDBACK_URL=$VITE_FEEDBACK_URL
ENV VITE_ENABLE_LAN_DISCOVERY=$VITE_ENABLE_LAN_DISCOVERY
RUN npm run build

FROM golang:1.27-alpine AS backend-builder
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN rm -rf dist
COPY --from=frontend-builder /src/frontend/dist ./dist
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/origodrop .

FROM alpine:3.21
RUN apk add --no-cache ca-certificates && adduser -D -H -u 10001 origodrop
WORKDIR /app
COPY --from=backend-builder /out/origodrop /app/origodrop
RUN mkdir -p /app/data && chown -R origodrop:origodrop /app
USER origodrop
EXPOSE 8080
ENV SERVER_ADDR=:8080
ENV STATS_FILE=/app/data/stats.json
HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
ENTRYPOINT ["/app/origodrop"]
