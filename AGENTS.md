---
description: Project architecture, commands, coding conventions, and multi-agent orchestration protocol for FinTrack.
---

# AGENTS.md — FinTrack (`finance-tracker`)

## 1. Tech Stack & Repository Layout

FinTrack is a self-hosted personal and family wealth ledger backed by a shared PostgreSQL server and served by a single lightweight Node.js process, with a customizable per-user display currency symbol (default `€`, display-only).

- **Frontend (`src/`)**: React 19, TypeScript 7 (`strict: true`), Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), Recharts 3, Lucide React.
  - `src/api.ts` — Typed `fetch('/api/...')` client (`ApiError`, CSRF header `X-Requested-With: fetch`).
  - `src/App.tsx` — Main workspace UI, state orchestration, and views (`overview`, `ledger`, `family`, `profile`, `admin`).
  - `src/components/` — `AccountAndEntryModals.tsx`, `AnalyticsCharts.tsx`, `AuthAndApprovalGate.tsx`, `CurrencySettings.tsx`, `ErrorBoundary.tsx`, `FamilyAndAdminViews.tsx`, `GuestModeViews.tsx`, `UserPanelSection.tsx`, `WelcomeEntryScreen.tsx`.
  - `src/repositories/` — `financeRepository.ts`, `localStorageRepository.ts`, `localStorageRepository.test.ts`, `apiRepository.ts`.
  - `src/types/finance.ts` — Shared TypeScript interfaces, `DEFAULT_CURRENCY_SYMBOL`, `CURRENCY_PRESETS`, and `VALIDATION_LIMITS` (including `MAX_AMOUNT`, `CURRENCY_SYMBOL_*`, shared by both client and server).
  - `src/utils/formatters.ts` & `src/utils/formatters.test.ts` — Currency formatting (`formatCurrency`, `formatCompactCurrency`), rounding (`roundAmount`), currency symbol validation/normalization (`isValidCurrencySymbol`, `normalizeCurrencySymbol`), balance history reconstruction, monthly growth calculation, and unit tests.
- **Backend (`server/`)**: Node.js 22 (ESM, `NodeNext`), Express 4, `pg` (`node-postgres`, lean pool `PG_POOL_MAX=5`).
  - `server/index.ts` — Process entrypoint, `.env` loader, migration trigger, static `dist/` SPA hosting, graceful shutdown.
  - `server/app.ts` — Express REST API (`createApp(pool, options)`), security headers, CSRF guard, auth, user preferences (`PATCH /api/user/preferences`), and financial endpoints.
  - `server/auth.ts` — `crypto.scrypt` password hashing, SHA-256 `HttpOnly` session cookies, first-user-only Admin bootstrap (`shouldBootstrapAdmin`), optional Google OAuth 2.0.
  - `server/db.ts` — PostgreSQL pool, `withTransaction`, and idempotent SQL migration runner.
  - `server/migrations/` — Sequential idempotent PostgreSQL migrations: `001_init.sql`, `002_user_account_deletion.sql`, `003_guest_sync_idempotency.sql`, `004_user_currency_preference.sql` (`users.currency_symbol`).
  - `server/app.test.ts` — End-to-end PostgreSQL API integration tests.
- **Deployment & CI/CD**:
  - `.github/workflows/ci.yml` — PR & `main` CI with `postgres:16-alpine` service container.
  - `.github/workflows/deploy.yml` — Verify -> SSH/rsync deploy to Linux server (`npm ci --omit=dev`) -> automated SemVer GitHub Release (`vX.Y.Z`).
  - `deploy/` — `setup-shared-postgres.sh`, `patrimoine-eur.service`.
  - `security_spec.md` & `DEPLOYMENT.md` — Authoritative security invariants and Linux server runbook.

---

## 2. Exact Commands

| Task | Command | Notes |
| --- | --- | --- |
| Install dependencies | `npm ci` | Use `npm ci --omit=dev` on production server (`express` + `pg` only). |
| Frontend dev server | `npm run dev` | Vite on port `3000`, proxies `/api` to `http://127.0.0.1:3001`. |
| Backend dev server | `npm run dev:server` | Builds `server/` and starts `node dist-server/server/index.js` (requires `DATABASE_URL`). |
| Typecheck & Lint | `npm run lint` | Runs `tsc --noEmit && tsc -p tsconfig.server.json --noEmit` (strict mode for both client & server). |
| Unit tests | `npm run test:unit` | `node --experimental-strip-types --test src/utils/formatters.test.ts src/repositories/localStorageRepository.test.ts src/utils/welcomeGate.test.ts` |
| API integration tests | `npm run test:api` | Compiles server and runs `server/app.test.ts` (requires `DATABASE_URL`; auto-skips if unset). |
| Full test suite | `npm test` | Runs `npm run test:unit && npm run test:api`. |
| Full production build | `npm run build` | Runs `npm run build:client` (`vite build` -> `dist/`) and `npm run build:server` (`tsc -p tsconfig.server.json` -> `dist-server/`). |
| Clean build artifacts | `npm run clean` | Removes `dist/` and `dist-server/`. |

---

## 3. Coding Conventions & Invariants

### TypeScript & Module Resolution
- Both `tsconfig.json` (client) and `tsconfig.server.json` (server) enforce `"strict": true`. Never introduce `any` unless narrowly typed at a JSON boundary.
- Server modules (`server/**/*.ts`) use `"moduleResolution": "NodeNext"` and MUST use `.js` extensions on relative imports (e.g. `import { createPool } from './db.js'`).
- Pure utility modules tested directly by Node (`src/utils/*.ts`) use explicit `.ts` extensions for relative imports so both Vite and `node --experimental-strip-types --test` resolve them cleanly.
- Keep `dependencies` in `package.json` strictly limited to production server runtime packages (`express`, `pg`) to minimize disk usage on the deployment server; place frontend/build/type packages in `devDependencies`.

### Money, Database & Security Rules
- **Exact cent math & display currency**: Store all monetary amounts and balances in PostgreSQL as `BIGINT` cents (`balance_cents`, `amount_cents`). On the frontend, always use `roundAmount()`, `formatCurrency()`, and `formatCompactCurrency()` from `src/utils/formatters.ts`. Per-user display currency (`users.currency_symbol`, default `'€'`, updated via `PATCH /api/user/preferences` or `localStorage` in Guest Mode) is display-only with no FX conversion.
- **ACID & deadlock safety**: All balance mutations, `targetBalance` reconciliations, transfers, and family membership updates MUST run inside `withTransaction(pool, ...)` with `SELECT ... FOR UPDATE`. When locking multiple accounts, always sort IDs deterministically (`ORDER BY id FOR UPDATE`) to prevent deadlocks.
- **Schema migrations**: Never edit an already-applied migration in place; add sequential numbered files (e.g. `server/migrations/005_<name>.sql`) that are idempotent and uphold `CHECK` constraints.
- **Validation parity**: Keep limits synchronized with `VALIDATION_LIMITS` (`MAX_AMOUNT`, `CURRENCY_SYMBOL_MIN_LENGTH`, `CURRENCY_SYMBOL_MAX_LENGTH`, `CURRENCY_SYMBOL_PATTERN`, etc.) in `src/types/finance.ts` and SQL `CHECK` constraints.
- **Error handling**: Throw `HttpError(status, message)` in `server/app.ts` (returns `{ error: string }`); handle via `ApiError` in `src/api.ts` and display user-friendly messages in modals or the top error banner without leaking stack traces or PII.
- **Security invariants (see `security_spec.md`)**:
  - Every financial route requires `withAuth(..., { approved: true })`; admin routes require `{ approved: true, admin: true }`; `PATCH /api/user/preferences` requires `withAuth(...)`.
  - Family access MUST verify membership in `family_members` (not `users.family_id` alone).
  - Personal accounts with `visible_to_family = TRUE` are strictly read-only for other family members.
  - Cross-workspace (`Personal <-> Family`) transfers can only be edited/deleted by a user who has write access to both legs.
  - Only the first user created in `users` is auto-promoted to Admin; never re-introduce hardcoded admin emails or `ADMIN_EMAIL` env overrides.
  - All mutating `/api/*` endpoints require `X-Requested-With: fetch`.

### UI & Styling
- Preserve the warm editorial palette (`#FAF8F5` canvas, `#FFFFFF` cards, `#E5E0D8` borders, `#0F5338` primary forest accent, `#18181B` ink, `#57534E` secondary text, `#15803D` gain, `#B91C1C` loss) and typography (`Fraunces` display, `Plus Jakarta Sans` UI, `JetBrains Mono` / `tabular-nums` for monetary figures).
- Modals must include `role="dialog"`, `aria-modal="true"`, `Escape`/backdrop dismissal when idle, inline error display, and must NOT wipe user inputs on background state refreshes.

### Git & CI/CD Flow
- Never commit directly to `main`. Create a feature branch, open a PR targeting `main`, ensure GitHub Actions CI passes (including live PostgreSQL integration tests), and wait for user approval & merge to trigger deployment and release creation.

---

## 4. Multi-Agent Orchestration Protocol

1. **Mandatory 4-Stage Pipeline**: Always delegate multi-file features through the ordered pipeline:
   `architect` -> `engineer` -> `tester` -> `reviewer`
2. **Strict Role Boundaries**: Never allow any subagent to modify files outside its role boundary:
   - `architect`: Read-only on code/tests; may ONLY write/update `docs/SPEC.md`.
   - `engineer`: May ONLY modify files explicitly assigned to it for the current task; must NOT alter `docs/SPEC.md` requirements without orchestrator approval.
   - `tester`: Read-only on application and test source code; executes verification commands/browser checks and produces structured bug reports.
   - `reviewer`: Strictly read-only on all files; audits diffs and returns `APPROVED` or `CHANGES_REQUESTED`.
3. **Safe Parallelization**: When spawning multiple `engineer` subagents in parallel, partition work along strictly non-overlapping file paths (e.g., `server/*` vs `src/components/*`) so parallel edits never conflict.
4. **Bounded Fix Loop**: Enforce a maximum of **3 fix iterations** total between `tester`/`reviewer` and `engineer`. If checks or review still fail after 3 iterations, stop and escalate to the user with the remaining blockers and reproduction details.
