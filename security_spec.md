# Server-Side & PostgreSQL Security Specification (`security_spec.md`)

## 1. Data & Authorization Invariants

1. **Admin Approval Gate**: Every user except the first registered user in the `users` table starts with `role = 'user'` and `status = 'pending'`. All financial API routes (`/api/state`, `/api/accounts*`, `/api/entries*`, `/api/transfers`, `/api/families*`, `/api/sync/guest-data`) strictly reject non-approved users with `403 Forbidden`.
2. **Session & CSRF Protection**:
   - Passwords are hashed with Node `crypto.scrypt` + per-user random salt and verified with `crypto.timingSafeEqual`.
   - Sessions use 256-bit random tokens hashed with SHA-256 in PostgreSQL `sessions` and stored in `HttpOnly`, `SameSite=Lax` cookies (`Secure` under HTTPS).
   - All mutating `/api/*` requests (`POST`, `PATCH`, `DELETE`) require the custom `X-Requested-With: fetch` header to block cross-site HTML form CSRF.
   - Google OAuth 2.0 enforces PKCE (`S256`), validates a short-lived single-use `HttpOnly`, `SameSite=Lax` CSRF `state` cookie in constant time (`crypto.timingSafeEqual`), strictly requires boolean `email_verified === true`, and refuses email-based linking if the account is already linked to a different `google_sub` (`google_account_conflict`).
3. **Verified Family Membership & PII Isolation**:
   - Family workspace access requires verified membership in the `family_members` join table (not just `users.family_id`).
   - Family member rosters return `display_name` only — user email addresses are exposed only to the user themselves and approved Admins.
   - Leaving a family atomically revokes `visible_to_family` on the user's personal accounts, removes them from `family_members`, and deletes the family if no members remain.
4. **Personal vs. Family Boundary & Read-Only Sharing**:
   - Personal accounts (`scope = 'personal'`) can only be mutated or deleted by their `owner_id`.
   - Personal accounts with `visible_to_family = TRUE` are exposed **read-only** to verified members of `shared_family_id`; family members receive `403 Forbidden` on any mutation attempt.
   - Cross-workspace (`Personal ↔ Family`) transfers cannot be edited or deleted by other family members who do not own both accounts.
5. **Relational & ACID Integrity**:
   - All monetary balances and amounts are stored as exact integer `BIGINT` cents (`balance_cents`, `amount_cents`) with PostgreSQL `CHECK` constraints enforcing valid bounds (`VALIDATION_LIMITS.MAX_AMOUNT`), scopes, and transfer consistency.
   - Account balance updates, transfers, and `targetBalance` reconciliations execute inside PostgreSQL `BEGIN ... SELECT ... FOR UPDATE ... COMMIT` transactions with deterministic lock ordering to prevent race conditions and deadlocks.
6. **Guest Mode Local Isolation & Server-Enforced Sync Integrity**:
   - Unauthenticated Guest Mode data is stored strictly locally in browser `localStorage` and never touches PostgreSQL until the user signs in and holds an administrator-approved session.
   - `POST /api/sync/guest-data` requires an authenticated, approved session and the `X-Requested-With: fetch` CSRF header, unconditionally forces `scope = 'personal'`, `owner_id = user.uid`, `family_id = NULL`, `visible_to_family = FALSE`, and `shared_family_id = NULL` (ignoring any forged client ownership or family fields), validates exact integer-cent balance-to-entry parity and transfer pair integrity before opening a transaction, enforces payload and batch caps (`100` accounts, `5,000` entries, `2 MiB`), and commits atomically and idempotently via `guest_sync_batches` locked under `SELECT uid FROM users WHERE uid = $1 FOR UPDATE`.
7. **Display Currency Preference Isolation & Validation Parity**:
   - `PATCH /api/user/preferences` requires an authenticated session (`withAuth`) and the `X-Requested-With: fetch` CSRF header, and scopes its update strictly to `WHERE uid = req.authUser.uid` so a user can never mutate another user's display currency or default reminder lead-time preference.
   - `users.currency_symbol` (added in `004_user_currency_preference.sql`, default `'€'`, display-only) enforces 1–5 trimmed non-numeric code points and rejects whitespace, control characters, digits, `+`, `-`, `\`, quotes, and angle brackets identically across frontend validation (`isValidCurrencySymbol`), backend validation (`validateCurrencySymbol`), and the PostgreSQL `chk_users_currency_symbol` `CHECK` constraint.
8. **Subscription Calendar Security & Isolation Invariants**:
   - All subscription endpoints (`/api/subscriptions*`) enforce `withAuth(..., { approved: true })`, require the `X-Requested-With: fetch` CSRF header on every mutating request (`POST`, `PATCH`, `DELETE`), and run all writes inside PostgreSQL `withTransaction` blocks with `SELECT ... FOR UPDATE`.
   - Personal subscriptions (`scope = 'personal'`) are strictly isolated to their `owner_id` (other users, including family members, receive `403 Forbidden`). Family subscriptions (`scope = 'family'`) require verified membership in `family_members` (not `users.family_id` alone); non-members receive `403 Forbidden`.
   - **SSRF Prevention**: The backend never fetches user-supplied URLs or favicons. `website_domain` is strictly validated as a hostname (`SUBSCRIPTION_DOMAIN_PATTERN`, max 120 chars) and rendered client-side only. `GET /api/fx-rates` communicates exclusively with the static allowlisted upstream URL `https://api.frankfurter.app/latest?from=EUR` with a short timeout and in-memory caching/fallback.
   - **Relational & Exact-Cent Integrity**: `subscriptions` and `subscription_overrides` (`005_subscriptions.sql`) store monetary amounts as exact integer `BIGINT` cents (`amount_cents`, `override_amount_cents`) with `CHECK` constraints enforcing positive bounds (`<= VALIDATION_LIMITS.MAX_AMOUNT`), valid calendar dates, scope/family parity, recurrence consistency, and override action constraints.
   - **Guest Sync & Account Deletion Integrity**: `POST /api/sync/guest-data` enforces subscription and override batch caps (`500` subscriptions, `200` overrides per item) and unconditionally forces `scope = 'personal'`, `owner_id = user.uid`, and `family_id = NULL` on all imported subscriptions (ignoring forged client ownership/family fields). `DELETE /api/user` deletes personal subscriptions and reassigns shared family subscriptions to the earliest remaining `family_members` successor rather than cascade-deleting shared household bills.

## 2. Automated Verification

All invariants above are verified automatically on every Pull Request and push to `main` via `npm test` against a live `postgres:16-alpine` instance in `.github/workflows/ci.yml` (`server/app.test.ts`, `src/utils/formatters.test.ts`, `src/utils/subscriptions.test.ts`, `src/repositories/localStorageRepository.test.ts`, and `src/utils/welcomeGate.test.ts`).
