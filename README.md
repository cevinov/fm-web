# FM-Web

Self-hosted Football Manager web simulation built with TypeScript, React, Fastify, SQLite (`better-sqlite3`), PixiJS, and Three.js.

- **Language:** English (`EN`)
- **Currency:** US Dollars (`USD` / `$`)
- **Default Port:** `7779`

## Local Development

```bash
npm ci
npm run build
npm run dev
```

Run tests and typechecks across workspaces:

```bash
npm run typecheck
npm test
```

## Self-Hosting (Docker, Cloudflare Tunnel & Tailscale)

FM-Web ships with a production multi-stage `Dockerfile` and `docker-compose.yml` that serve both the Fastify API/WebSocket server and the compiled React SPA on port **`7779`**.

### 1. Run with Docker Compose

```bash
docker compose up -d --build
```

- **Web & API URL:** `http://localhost:7779`
- **Healthcheck endpoint:** `GET /healthz`
- **Persistent storage:** `./data` is bind-mounted to `/app/data`, storing `meta.db`, per-save SQLite `.db` files, checkpoints, and imported real-world data packs.
- **Reverse-proxy support:** `FM_TRUST_PROXY=true` is enabled by default so Fastify accurately resolves client IP addresses and `X-Forwarded-Proto` headers behind TLS-terminating proxies.

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `FM_PORT` | `7779` | HTTP & WebSocket listen port |
| `FM_HOST` | `0.0.0.0` | Network interface to bind |
| `FM_DATA_DIR` | `/app/data` | Persistent SQLite saves & packs directory |
| `FM_WEB_DIST_DIR` | `/app/apps/web/dist` | Compiled frontend SPA directory |
| `FM_TRUST_PROXY` | `true` | Trust reverse-proxy `X-Forwarded-*` headers |

### 2. Expose Safely via Cloudflare Tunnel

Point a Cloudflare Tunnel ingress rule at the local FM-Web container without opening inbound firewall ports:

```bash
cloudflared tunnel --url http://localhost:7779
```

Or in a named tunnel `config.yml`:

```yaml
ingress:
  - hostname: fm.yourdomain.com
    service: http://localhost:7779
  - service: http_status:404
```

Cloudflare automatically handles HTTPS and WebSocket proxying (`/ws/match/...`), and `FM_TRUST_PROXY=true` ensures secure session cookies and rate limiting work properly behind the tunnel.

### 3. Private Mesh Access via Tailscale

To play privately across your laptop, tablet, or phone without exposing a public domain:

1. Start FM-Web with `docker compose up -d --build` on your host machine.
2. Access it directly over your tailnet at `http://<tailscale-hostname>:7779`, or publish HTTPS inside your tailnet using Tailscale Serve:

```bash
tailscale serve --bg 7779
```

## CI/CD & Prebuilt GHCR Deployment

GitHub Actions (`.github/workflows/ci-cd.yml`) runs `npm run typecheck`, `npm run build`, and `npm test` on every push and pull request, then publishes a multi-arch (`linux/amd64`, `linux/arm64`) image to `ghcr.io/cevinov/fm-web:latest` whenever `main` or a `v*` tag passes verification.

To deploy or update using the prebuilt image without compiling on your server:

```bash
docker compose -f docker-compose.prod.yml pull
docker compose -f docker-compose.prod.yml up -d
```
