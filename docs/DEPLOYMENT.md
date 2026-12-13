# Deployment

Production runs as three containers, defined in [`docker-compose.prod.yml`](../docker-compose.prod.yml):

```
 browser ──HTTPS──▶ web (srvx, :3000) ──/api/* (private network)──▶ server (Nest, :8787) ──▶ postgres
                     │ SSR pages + built assets
                     └ server-side rendering calls the API over the private network too
```

- **web** is the only public service. `apps/web/serve.mjs` serves TanStack Start's SSR
  handler and the built client assets with [srvx](https://srvx.h3.dev), and forwards every
  `/api/*` request to the API. The proxy streams in both directions, so the live session
  stream (SSE) works through it. The browser therefore talks to one origin: the web bundle is
  built with `VITE_API_URL=""` (relative URLs), and `API_INTERNAL_URL` tells both server-side
  rendering and the proxy where the API is.
- **server** is the Nest API. It applies database migrations on start (`AUTO_MIGRATE`,
  default `true`) and seeds the built-in councils.
- **postgres** keeps councils, sessions, event logs, the LLM response cache and assistant
  conversations in the `aether-pgdata` volume.

## Images

One multi-stage [`Dockerfile`](../Dockerfile) builds both runtime images from the pnpm
workspace:

| Target   | Contents                                                        | Command                         | Health check      |
| -------- | --------------------------------------------------------------- | ------------------------------- | ----------------- |
| `server` | production dependencies, `apps/server/dist`, `drizzle/`, shared | `node apps/server/dist/main.js` | `GET /api/health` |
| `web`    | production dependencies, `apps/web/dist`, `serve.mjs`, shared   | `node serve.mjs`                | `GET /`           |

Both run as the unprivileged `node` user. Build arguments: `NODE_IMAGE` (default
`node:26-alpine`), `PNPM_VERSION` (matches `packageManager`), and `VITE_API_URL` for the web
bundle (default empty = same origin).

## Environment

| Variable                    | Service | Notes                                                                                                                                                                                                                                                                                           |
| --------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SERVICE_PASSWORD_POSTGRES` | all     | Database password. Coolify generates it; set it yourself elsewhere.                                                                                                                                                                                                                             |
| `OPENROUTER_API_KEY`        | server  | Secret. Required when `LLM_PROVIDER=openrouter`. With `PLATFORM_KEY_FOR_USERS=false` it is never used for signed-in users, who run on their own keys.                                                                                                                                           |
| `LLM_PROVIDER`              | server  | Default `openrouter` in the production stack; `mock` runs the free demo engine.                                                                                                                                                                                                                 |
| `COUNCIL_MODEL`             | server  | Default `google/gemini-3.8-flash` (council members and the assistant).                                                                                                                                                                                                                          |
| `SUBAGENT_MODEL`            | server  | Default `anthropic/claude-haiku-5.5`.                                                                                                                                                                                                                                                           |
| `HEAD_TOKEN_BUDGET`         | server  | Default `60000`: the Head of Council's own per-session cap.                                                                                                                                                                                                                                     |
| `LINK_READING`              | server  | Default `true`: the server reads the pages behind links signed-in users send (never guests'). `false` leaves links as plain text. Needs outbound HTTPS from the server container. Private and local-network addresses are refused unless `WEB_FETCH_ALLOW_PRIVATE=true` (for local tests only). |
| `SESSION_TOKEN_BUDGET`      | server  | Default `auto`.                                                                                                                                                                                                                                                                                 |
| `WEB_ORIGIN`                | server  | Public URL(s) of the app, comma-separated (CORS and the CSRF Origin check); default `https://aether.toctive.com`. **Every domain the app is served on must be listed**, or sign-in and every other write from that domain is refused with 403.                                                  |
| `SIGNUP_ENABLED`            | server  | Default `true`; `false` closes registration.                                                                                                                                                                                                                                                    |
| `TRUST_PROXY`               | server  | Default `true` (one hop: the web proxy), so login throttling sees client IPs.                                                                                                                                                                                                                   |
| `AUTH_SECRET`               | server  | Encrypts users' saved OpenRouter keys. The stack takes it from Coolify's generated `SERVICE_BASE64_64_AUTHSECRET`; elsewhere set 32+ random characters. **Keep it stable**: changing it makes saved keys unreadable and users must re-enter them.                                               |
| `PLATFORM_KEY_FOR_USERS`    | server  | Default `false`: users run on their own OpenRouter key (or the demo). `true` lets keyless users spend the server's `OPENROUTER_API_KEY`.                                                                                                                                                        |
| `API_INTERNAL_URL`          | web     | Set by the stack to `http://server:8787`.                                                                                                                                                                                                                                                       |

Any other variable from the [configuration table](../README.md#configuration) can be added
to the `server` service the same way.

## Running the stack anywhere

```bash
export SERVICE_PASSWORD_POSTGRES=change-me OPENROUTER_API_KEY=sk-or-...
docker compose -f docker-compose.prod.yml up -d --build
```

The `web` service only `expose`s port 3000; put a reverse proxy in front, or add
`ports: ['3000:3000']` in an override file for a quick local test. Use `LLM_PROVIDER=mock` to
try it without a key.

## Coolify

The app is deployed as a **Docker Compose** resource built from this repository:

1. New resource → Public repository → this repo, branch `main` (or the release branch),
   build pack **Docker Compose**, compose file `docker-compose.prod.yml`.
2. Domains: assign the public domain to the `web` service on port 3000 (for example
   `https://aether.toctive.com:3000`); leave `server` and `postgres` without domains.
3. Environment: set `OPENROUTER_API_KEY` as a secret; adjust models or `LLM_PROVIDER` if
   needed. `SERVICE_PASSWORD_POSTGRES` is generated by Coolify.
4. Deploy. Coolify waits for the health checks (postgres → server → web).

Anyone can sign up (`SIGNUP_ENABLED=false` closes registration). Guests run the built-in
templates on the demo engine; signed-in users run on the OpenRouter key they save under
Settings, so the server's own key is not spent on them unless `PLATFORM_KEY_FOR_USERS=true`.

Set `WEB_ORIGIN` to every public origin of the `web` service, comma-separated (for example
`https://aether.toctive.com,https://aether.example.org`): requests that change data are refused
when their `Origin` is not in that list.

## Accounts

Users change their own password under **Settings** (this signs out their other devices). There
is no email reset; the operator resets a forgotten password from the server container:

```bash
# Prints a random new password:
docker compose -f docker-compose.prod.yml exec server node apps/server/dist/cli/reset-password.js user@example.com
# Or sets the one piped in:
printf '%s' 'the-new-password' | docker compose -f docker-compose.prod.yml exec -T server node apps/server/dist/cli/reset-password.js user@example.com
```

The account is signed out everywhere. Exit code 1 means the reset was refused (no such account,
a password that is too short) or failed; 2 is a usage error.
