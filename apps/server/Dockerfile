# syntax=docker/dockerfile:1
# Build context: repository root.
FROM rust:1.100-bookworm AS builder

WORKDIR /build
COPY Cargo.toml Cargo.lock rust-toolchain.toml ./
COPY apps/server ./apps/server
# assistant.rs embeds the avatar at compile time.
COPY brand/assistant/clip-pal.png ./brand/assistant/clip-pal.png
RUN cargo build --release -p ppipac-server

FROM debian:bookworm-slim AS runtime

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home --home-dir /home/ppipac ppipac \
    && mkdir -p /data \
    && chown ppipac:ppipac /data

COPY --from=builder /build/target/release/ppipac-server /usr/local/bin/ppipac-server

USER ppipac
ENV BIND_ADDR=0.0.0.0 \
    PORT=8080 \
    DATA_DIR=/data \
    RUST_LOG=info

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/ppipac-server"]
