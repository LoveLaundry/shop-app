# Shop Counter

Shop portal for customers of LoveLaundry. It talks to the existing services;
all business records stay in those services. Local storage is used only for the
session, draft order text, display preferences and unsent-order retries.

- **Deploy target:** shop.lovelaundry.lk
- **Dev port:** 5174
- **Sign-in:** `POST /client/auth/login` with `client_type: SHOP`
- **Session storage:** `ll_shop_session` (namespaced — never shared with another app)
- **Feature guide:** `/features`, reachable from the sidebar and command palette

## Rules this app must keep

1. The tenant comes from the server-confirmed account session, never from a guessed URL, body or query value.
2. Final money is computed by `bill_service`. The POS may display a clearly labelled quotation estimate, but never submits client-calculated prices.
3. Orders are written only through the declared `POST /client-portal/shop/orders`. A local queue entry is not a confirmed order; success is shown only after the POST resolves.
4. Orders are scoped by the server-confirmed shop account. The backend supports `X-Idempotency-Key`; retries reuse the same key so a lost response cannot create a duplicate order. Retries remain user-triggered and queued orders are never presented as confirmed.
5. The POS catalog comes from `GET /client-portal/shop/quotation-catalog`, scoped to the signed-in shop and laundry. Orders include the selected quotation ID; the server validates every item and specification against it.
6. POS totals are quotation estimates only. The client never submits prices, and the laundry confirms received quantities before final billing.
7. No feature assumes an endpoint that is not wired in this app. Gate passes, linen tags, deliveries and separate invoices belong to other portals.
8. Association candidates from a 409 show only fields the server returned. Missing status or role is labelled as pending verification or not supplied.

## Run

```bash
npm install
npm run dev     # http://localhost:5174
npm test        # Node tests for theme contrast and pure feature helpers
npm run build   # tsc --noEmit && vite build
```

## Build-time environment

Public `VITE_*` variables are inlined at build time (see `.env.example`).
With no variables set the app uses the same-origin `/api/user` and
`/api/bills` paths, which the nginx config and `vercel.json` rewrites proxy
to the services. Production builds always use these same-origin proxy paths,
even if API URL overrides are present, because the session is carried in a
same-site httpOnly cookie. Set absolute service URLs only for local development
against remote backends, and update the CSP `connect-src`/nginx allow-list if
you do.

## Docker & VPS deployment

`Dockerfile`, `.dockerignore`, `docker-compose.yml` and `.env.example` are
provided. The nginx image proxies `/api/*` to the `bills-backend` and
`user-backend` containers on the shared `lovelaundry` Docker network.

```bash
docker compose up -d --build
```

The app binds `127.0.0.1:${HTTP_PORT:-8081}` → `80`; front it with a host
reverse proxy for TLS. `VITE_*` values are build-time — override them with
`docker compose build --build-arg VITE_...=...` or a `compose.override.yml`
on the server. GitHub Actions deploys on push to `main`:

- **Vercel** — when `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`
  secrets are configured.
- **Any VPS** (Hostinger, AWS EC2, ...) — when `VPS_HOST`, `VPS_USER` and
  `VPS_SSH_KEY` secrets are set (`VPS_PORT` optional, default 22). The
  workflow rsyncs the repository to `VPS_DEPLOY_PATH` (variable, default
  `/opt/<repo>`) and runs `docker compose up -d --build --wait`. The server
  needs Docker Engine + the Compose plugin.

---
BEYOND Software Creation by T.D Rasindu Dulshan Siriwardhana
