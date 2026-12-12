# FinTrack

A self-hosted personal and family wealth ledger backed by PostgreSQL and served by a single lightweight Node.js process.

---

## Features

- **Personal, Family & Combined Workspaces** — Track bank, cash, and savings accounts in separate personal and shared family spaces, or inspect your combined net worth.
- **Customizable Display Currency** — Choose a display currency symbol (defaults to `€`, positioned before the value) from curated presets (`€`, `$`, `£`, `CHF`, `¥`, `CA$`, `zł`, etc.) or enter a custom 1–5 character symbol. Persisted per-user in PostgreSQL (`PATCH /api/user/preferences`) for authenticated accounts and in `localStorage` for Guest Mode (display-only; stored balances are never converted).
- **Exact Cent Accounting** — All monetary amounts and balances are stored as PostgreSQL `BIGINT` cents with ACID transactions (`SELECT ... FOR UPDATE`) and deterministic lock ordering to prevent race conditions and deadlocks.
- **Ledger Operations & Reconciliation** — Record deposits, withdrawals, target-balance reconciliations, and atomic intra-workspace or cross-workspace (`Personal ↔ Family`) transfers.
- **Read-Only Family Sharing** — Create or join a family workspace via invite code and optionally share personal accounts with verified family members as strictly read-only.
- **Balance Analytics** — Interactive Recharts visualizations for historical net worth (`1M`, `3M`, `1Y`, `ALL`) and monthly inflows/outflows.
- **Authentication & Admin Approval Gate** — Built-in email/password authentication (`crypto.scrypt` + `HttpOnly` session cookies) and optional Google OAuth 2.0 Sign-In. The very first registered user is automatically promoted to Admin; subsequent registrations require Admin approval before accessing financial data.
- **Low-Footprint Self-Hosting** — Production runtime depends only on `express` and `pg` (`npm ci --omit=dev`), designed to share a single native PostgreSQL server alongside other apps.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript (strict), Vite 8, Tailwind CSS v4, Recharts 3, Lucide React |
| **Backend** | Node.js 22 (ESM), Express 4, `pg` (`node-postgres`) |
| **Database** | PostgreSQL 16+ with automatic idempotent SQL migrations (`server/migrations/`) |
| **CI/CD** | GitHub Actions (`postgres:16-alpine` integration tests, SSH/rsync deploy, automated SemVer releases) |

---

## Repository Structure

```text
├── src/
│   ├── api.ts                        # Typed /api fetch client with CSRF header
│   ├── App.tsx                       # Main workspace UI (overview, ledger, family, profile, admin)
│   ├── components/                   # Modals, currency settings, analytics charts, auth gate, user panel, family/admin & guest views
│   ├── repositories/                 # Guest localStorage & authenticated API repositories
│   ├── types/finance.ts              # Shared TypeScript interfaces, currency presets & VALIDATION_LIMITS
│   └── utils/formatters.ts           # Currency formatting (formatCurrency, formatCompactCurrency), rounding (roundAmount), balance history & unit tests
├── server/
│   ├── index.ts                      # Server entrypoint, .env loader, migrations, SPA hosting
│   ├── app.ts                        # Express REST API, security headers, CSRF & auth guards
│   ├── auth.ts                       # scrypt password hashing, sessions, Google OAuth 2.0
│   ├── db.ts                         # PostgreSQL pool, transactions & migration runner
│   ├── migrations/                   # Sequential idempotent PostgreSQL migrations (001_init.sql .. 004_user_currency_preference.sql)
│   └── app.test.ts                   # End-to-end PostgreSQL API integration tests
├── deploy/
│   ├── setup-shared-postgres.sh      # Reusable isolated DB/role setup script
│   └── patrimoine-eur.service        # systemd unit file (legacy unit name preserved for zero-downtime deploys)
├── .github/workflows/
│   ├── ci.yml                        # PR & main verification (typecheck, tests, build)
│   └── deploy.yml                    # Production deploy + automated SemVer GitHub Release
├── DEPLOYMENT.md                     # Self-hosted Linux server & CI/CD runbook
├── security_spec.md                  # Authoritative security & data-integrity invariants
└── AGENTS.md                         # Project conventions & multi-agent workflow rules
```

---

## Getting Started (Local Development)

### Prerequisites

- **Node.js 22+**
- **PostgreSQL 16+** (local install or Docker container)

### 1. Install dependencies

```bash
npm ci
```

### 2. Configure environment variables

Copy `.env.example` to `.env` and set `DATABASE_URL`:

```bash
cp .env.example .env
```

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string (e.g. `postgres://user:pass@127.0.0.1:5432/finance_tracker`) |
| `HOST` | No | `127.0.0.1` | Server bind address |
| `PORT` | No | `3001` | Backend API & static server port |
| `NODE_ENV` | No | `development` | Set to `production` in production (`Secure` cookies, static SPA serving) |
| `APP_URL` | Optional | — | Public base URL (required when Google OAuth is enabled) |
| `PG_POOL_MAX` | No | `5` | Maximum PostgreSQL pool connections |
| `GOOGLE_CLIENT_ID` | Optional | — | Google OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | Optional | — | Google OAuth 2.0 Client Secret |

### 3. Run in development mode

Start the backend API (runs SQL migrations automatically on startup):

```bash
npm run dev:server
```

In a second terminal, start the Vite frontend dev server (proxies `/api` to `http://127.0.0.1:3001`):

```bash
npm run dev
```

Open `http://localhost:3000`. The first user account you register is automatically approved and granted the `admin` role.

---

## Scripts & Testing

| Command | Description |
| --- | --- |
| `npm run dev` | Start Vite frontend dev server on port `3000` |
| `npm run dev:server` | Compile `server/` and start Express API on port `3001` |
| `npm run build` | Build frontend (`dist/`) and backend (`dist-server/`) for production |
| `npm start` | Start the compiled production server (`node dist-server/server/index.js`) |
| `npm run lint` | Strict TypeScript type-check for both client and server (`npm run typecheck`) |
| `npm run test:unit` | Run unit tests (`src/utils/formatters.test.ts`, `src/repositories/localStorageRepository.test.ts`, `src/utils/welcomeGate.test.ts`) |
| `npm run test:api` | Run PostgreSQL API integration tests (`server/app.test.ts`, requires `DATABASE_URL`) |
| `npm test` | Run unit tests and API integration tests |
| `npm run clean` | Remove `dist/` and `dist-server/` |

---

## REST API Overview

All mutating requests (`POST`, `PATCH`, `DELETE`) must include the `X-Requested-With: fetch` header. Financial routes require an authenticated and Admin-approved session; Admin routes additionally require `role = 'admin'`.

| Group | Endpoints |
| --- | --- |
| **Health** | `GET /api/health` |
| **Auth** | `GET /api/auth/providers`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/google`, `GET /api/auth/google/callback` |
| **Workspace & Sync** | `GET /api/state`, `POST /api/sync/guest-data` |
| **Accounts** | `POST /api/accounts`, `PATCH /api/accounts/:id`, `DELETE /api/accounts/:id` |
| **Ledger & Transfers** | `POST /api/entries`, `PATCH /api/entries/:id`, `DELETE /api/entries/:id`, `POST /api/transfers` |
| **Family** | `POST /api/families`, `POST /api/families/join`, `POST /api/families/leave` |
| **User & Preferences** | `PATCH /api/user/profile`, `PATCH /api/user/preferences`, `PATCH /api/user/email`, `PATCH /api/user/password`, `DELETE /api/user` |
| **Admin** | `PATCH /api/admin/users/:uid` |

---

## Security & Data Integrity

Key guarantees enforced by the backend and PostgreSQL schema:

- **Password & Session Security** — Per-user salted `crypto.scrypt` password hashes with timing-safe comparison, 256-bit random session tokens stored as SHA-256 hashes, `HttpOnly` + `SameSite=Lax` cookies, and CSRF header checks.
- **Strict Isolation** — Family access is verified against `family_members`, member emails are never leaked to other family members, and shared personal accounts cannot be mutated by other users.
- **ACID Guarantees** — Balances, transfers, reconciliations, and family membership transitions execute inside PostgreSQL transactions with row-level locking.

See [`security_spec.md`](./security_spec.md) for the complete specification.

---

## Deployment & CI/CD

- **Pull Requests** run `.github/workflows/ci.yml` (`npm run lint`, `npm test` against a live `postgres:16-alpine` service, and `npm run build`).
- **Merging to `main`** triggers `.github/workflows/deploy.yml`, which verifies tests/builds, deploys compiled artifacts to the Linux server over SSH/rsync with `npm ci --omit=dev`, restarts the `systemd` service, and automatically publishes a SemVer GitHub Release (`vX.Y.Z`).

See [`DEPLOYMENT.md`](./DEPLOYMENT.md) for full Linux server, shared PostgreSQL, reverse proxy, Google OAuth, and GitHub Actions secret setup instructions.
