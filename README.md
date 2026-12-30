# Port Manager Dashboard

Personal, read-only web dashboard for inspecting local development ports managed by **[GithSoft/portctl](https://github.com/GithSoft/portctl)**.

> **Repository split:**
> - **[GithSoft/portctl](https://github.com/GithSoft/portctl)** (OSS, Rust): single-binary CLI, `@githsoft/portctl` npm package, and `portctl.pages.dev` documentation site. Owns `~/.config/portctl/registry/` with exclusive file locking.
> - **`tackelua/port-manager`** (this repo): private single-owner web UI that queries `portctl list --json` read-only and never writes to the registry. The legacy Node.js v1 CLI is preserved under Git tag `v1-legacy-node`.

## Security & Architecture

- **Read-only CLI integration:** Calls `portctl list --json` asynchronously (`execFile`, no shell) instead of reading/writing registry JSON directly.
- **Zero `lsof` DoS surface:** Probes registered ports via bounded-concurrency async TCP loopback connects (`150ms` timeout) behind a single-flight `5s` TTL cache and per-client sliding-window rate limiter (`30 req / 60s`).
- **Simple single-owner auth (`auth.js`, zero external deps):**
  - Direct localhost access (`http://127.0.0.1:4000`, `PORT_MANAGER_AUTH_MODE=auto`) works immediately on the local workstation.
  - Any proxied/remote request (Cloudflare Tunnel, reverse proxy headers, non-loopback `Host` header / DNS rebinding, or non-loopback bind) or `PORT_MANAGER_AUTH_MODE=required` fails closed (`403` if `PORT_MANAGER_AUTH_TOKEN` is unset, `401` if unauthenticated).
  - Unlock once in the browser with `PORT_MANAGER_AUTH_TOKEN` (`POST /api/login`) to receive a stateless HMAC-SHA256 signed `HttpOnly; SameSite=Lax` session cookie valid for **90 days** (`Secure` automatically set on HTTPS/proxied requests). Survives `pm2 restart`; rotating `PORT_MANAGER_AUTH_TOKEN` invalidates all prior cookies immediately with zero database or disk state.
  - Scripts can pass `Authorization: Bearer <token>`. Failed login/auth attempts are rate-limited (`10 / 5m`), and `POST /api/login` enforces same-origin CSRF checks.
- **Data minimization & XSS/CSP safety:** Never exposes host `pid`, `command`, or OS user; filters out `machine-local` infrastructure ports and `node_id` in proxied/public mode; enforces strict `Content-Security-Policy` and renders UI strictly via DOM APIs (`textContent`, validated `https?://` links).

## Run

```bash
npm install
npm test
PORT=4000 HOST=127.0.0.1 PORTCTL_BIN="$(which portctl)" npm start
```

With PM2 (generate a strong token via `openssl rand -hex 32` before exposing via tunnel):

```bash
PORT_MANAGER_AUTH_TOKEN="<generated-token>" PORT_MANAGER_TRUST_CF_PROXY=1 pm2 start ecosystem.config.cjs
```

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind address |
| `PORT` | `4000` | HTTP listen port |
| `PORTCTL_BIN` | `portctl` | Path to Rust `portctl` binary |
| `PORT_MANAGER_AUTH_MODE` | `auto` | `auto` (local direct OK, remote/proxied requires auth) or `required` (unrecognized values throw at startup) |
| `PORT_MANAGER_AUTH_TOKEN` | _(unset)_ | Single owner access token for login & Bearer API auth |
| `PORT_MANAGER_SESSION_MAX_AGE_SEC` | `7776000` (90d) | Signed cookie lifetime in seconds |
| `PORT_MANAGER_TRUST_CF_PROXY` | `0` | Set `1` behind Cloudflare Tunnel so rate limiting keys on `CF-Connecting-IP` |
| `PORT_MANAGER_PUBLIC_FILTER` | `0` | Set `1` to always hide `machine-local` infrastructure ports |
| `PORT_MANAGER_CACHE_TTL_MS` | `5000` | Snapshot cache TTL in ms |
| `PORT_MANAGER_RATE_LIMIT_MAX` | `30` | Max `/api/ports` requests per window per client |
| `PORT_MANAGER_RATE_LIMIT_WINDOW_MS` | `60000` | `/api/ports` rate-limit window in ms |
| `PORT_MANAGER_LOGIN_RATE_LIMIT_MAX` | `10` | Max failed auth attempts per client per window |
| `PORT_MANAGER_LOGIN_RATE_LIMIT_WINDOW_MS` | `300000` | Auth failure rate-limit window in ms |
