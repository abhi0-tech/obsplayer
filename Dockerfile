# Stage 1: Build React frontend
FROM node:22-slim AS frontend
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
RUN npm run build

# Stage 2: Build Rust backend
FROM rust:slim-bookworm AS backend
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config ca-certificates && rm -rf /var/lib/apt/lists/*
COPY Cargo.toml Cargo.lock ./
COPY src/ ./src/
RUN cargo build --release

# Stage 3: Minimal runtime image with Linux yt-dlp
FROM debian:bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl python3 \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /app/bin /app/data \
    && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /app/bin/yt-dlp \
    && chmod +x /app/bin/yt-dlp

COPY --from=backend /app/target/release/lucid-obs-player /app/lucid-obs-player
COPY --from=frontend /app/client/dist /app/client/dist

ENV HOST=0.0.0.0
ENV PORT=10000
EXPOSE 10000

CMD ["/app/lucid-obs-player"]
