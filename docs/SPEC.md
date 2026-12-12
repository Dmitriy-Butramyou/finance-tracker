# Technical Specification: Google Sign-In & Sign-Up on Login and Sign-Up Pages

**Branch:** `feat/google-oauth-signin`  
**Status:** Proposed  
**Base Version:** `v2.4.0`

---

## 1. Root-Cause Diagnosis

Inspection of the current codebase reveals that partial Google OAuth 2.0 backend endpoints and frontend buttons already exist, **but Google Sign-In and Sign-Up appear missing on the login and sign-up pages** due to the following design and implementation gaps:

1. **Buttons Completely Hidden When Unconfigured:** Both `src/components/WelcomeEntryScreen.tsx` (`{googleEnabled && ...}`) and `src/components/AuthAndApprovalGate.tsx` (`{googleEnabled && ...}`) omit the Google button entirely whenever `GET /api/auth/providers` returns `{ googleEnabled: false }` (the default whenever `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are unset or blank in `.env`), or while the provider check is in flight.
2. **Generic Single Label & Inconsistent Placement:** Even when enabled, the button always displays `"Continue with Google"` rather than mode-specific `"Sign in with Google"` / `"Sign up with Google"`, has no redirecting/disabled guard against double-clicks, and sits below the form on `WelcomeEntryScreen` vs. above the form in `AuthModal`.
3. **Browser Navigation Bug When Unconfigured:** `GET /api/auth/google` returns raw JSON `501` even for browser HTML navigations instead of redirecting back to `/?auth_error=google_not_configured`.
4. **OAuth 2.0 Security & Reliability Gaps (`server/auth.ts`, `server/app.ts`):**
   - Missing **PKCE (`S256`)** (`code_challenge` / `code_verifier`) on the Authorization Code exchange.
   - Non-constant-time CSRF `state` nonce comparison (`!==` instead of `crypto.timingSafeEqual`).
   - Cancelling on Google's consent screen (`?error=access_denied`) falls through to `invalid_oauth_state` instead of a dedicated `google_access_denied` error.
   - `fetch()` calls to Google's token and userinfo endpoints lack timeouts (`AbortSignal.timeout`) and `try/catch`, exposing raw `500` JSON on transient upstream network failures.
   - `info.email_verified` uses a truthy check instead of strict `info.email_verified === true`; email-based linking does not use `FOR UPDATE` or guard against overwriting an already-linked differing `google_sub`.
   - `isGoogleOAuthConfigured()` treats whitespace-only strings as configured; `getPublicAppUrl()` and `shouldUseSecureCookies()` do not handle comma-separated multi-proxy `X-Forwarded-Proto` / `X-Forwarded-Host` headers.
   - Google Sign-Up ignores the Guest Mode `currencySymbol` preference and loses the user's selected `signin`/`signup` tab if an OAuth error redirect occurs.
   - Zero PostgreSQL integration tests currently cover Google OAuth in `server/app.test.ts`.

---

## 2. Goal & Scope

### In Scope
- Render a dedicated, consistent Google authentication button on **both Login (`Sign In`) and Sign-Up (`Create Account`) views** across `WelcomeEntryScreen`, `AuthModal`, and `AuthScreen`:
  - Mode-aware labels: **`Sign in with Google`** on Login views and **`Sign up with Google`** on Sign-Up views.
  - Active OAuth flow when the server has `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` configured (`googleEnabled: true`).
  - Clear, non-broken, discoverable disabled state with a concise inline note when server credentials are not yet configured (`googleEnabled: false`), so the feature never mysteriously disappears and never dumps raw JSON.
- Harden the backend Google OAuth 2.0 Authorization Code flow with **PKCE (`S256`)**, constant-time CSRF `state` verification, strict `email_verified === true` enforcement, `google_sub` conflict protection, transactional concurrency safety, `access_denied` handling, upstream timeout/error recovery, multi-proxy `X-Forwarded-*` parsing, and Guest Mode `currencySymbol` + `?invite=` + `auth_mode` preservation.
- Add non-secret startup diagnostics in `server/index.ts` showing whether Google OAuth is enabled and the exact callback URI.
- Update `security_spec.md`, `DEPLOYMENT.md`, and `.env.example` with complete Google Cloud Console + Caddy/Nginx + `.env` setup instructions.
- Add comprehensive unit tests (`src/utils/welcomeGate.test.ts`) and end-to-end PostgreSQL API integration tests (`server/app.test.ts`).

### Explicit Non-Goals
- Adding other OAuth providers (GitHub, Apple, Microsoft).
- Unlinking/re-linking Google accounts from inside the authenticated User Panel (existing `hasGoogle` badge and password-setting flow in `UserPanelSection.tsx` remain intact).
- Auto-approving subsequent Google users — Security Invariant #1 (first-user-only Admin bootstrap; all subsequent users start `pending`) MUST remain strictly enforced.
- Adding external OAuth npm dependencies (the server runtime stays strictly `express` + `pg` + Node built-in `node:crypto` & `fetch`).

---

## 3. Target File Plan & Parallel Ownership Slices

Work is partitioned into **two strictly non-overlapping slices** with zero compile-time cross-dependencies so two `engineer` subagents can execute safely in parallel:

### Slice 1 — Backend OAuth 2.0 Hardening, Docs & API Integration Tests
| File | Action | Responsibilities |
| --- | --- | --- |
| `server/auth.ts` | Modify | Add `getGoogleOAuthCredentials()`, trim-safe `isGoogleOAuthConfigured()`, `generatePkcePair()`, `safeEqualStrings()`, and comma-safe `shouldUseSecureCookies()` / `getPublicAppUrl()`. |
| `server/app.ts` | Modify | Add optional `oauthFetch?: typeof fetch` to `CreateAppOptions`; harden `GET /api/auth/google` and `GET /api/auth/google/callback` (PKCE S256, `state` constant-time check, `mode`/`currencySymbol`/`invite` in state cookie, `access_denied`, timeouts + `try/catch`, strict `email_verified === true`, `FOR UPDATE` + `google_sub` conflict check, HTML redirect vs JSON 501 when unconfigured). |
| `server/index.ts` | Modify | Support optional leading `export ` in `loadDotEnvIfPresent()`; log non-secret Google OAuth enabled/disabled status and callback URL on startup. |
| `server/app.test.ts` | Modify | Add end-to-end PostgreSQL integration test suite covering `/api/auth/providers`, `/api/auth/google`, and `/api/auth/google/callback` (all success, linking, security, and error paths). |
| `security_spec.md` | Modify | Update Google OAuth 2.0 invariant to document PKCE (`S256`), constant-time CSRF `state` verification, `email_verified === true`, and `google_sub` conflict protection. |
| `DEPLOYMENT.md` | Modify | Expand Section 4 with step-by-step Google Cloud Console OAuth consent + Web Client setup, Caddy & Nginx notes, local dev `APP_URL`, and `journalctl` verification. |
| `.env.example` | Modify | Clarify `APP_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, Authorized JS origin, and Redirect URI comments. |

### Slice 2 — Shared Types, Frontend Utilities, Google Auth UI & Unit Tests
| File | Action | Responsibilities |
| --- | --- | --- |
| `src/types/finance.ts` | Modify | Export `AuthMode = 'signin' \| 'signup'` and `AuthProvidersResponse = { googleEnabled: boolean }`. |
| `src/api.ts` | Modify | Type `api.getAuthProviders()` with `AuthProvidersResponse`. |
| `src/utils/welcomeGate.ts` | Modify | Add pure helpers `AUTH_ERROR_MESSAGES`, `getAuthErrorMessage()`, `buildGoogleAuthUrl()`, and `parseOAuthReturnParams()`. |
| `src/utils/welcomeGate.test.ts` | Modify | Add unit tests for all new OAuth URL builder, return-param parser, and error message mapping helpers. |
| `src/components/GoogleAuthButton.tsx` | Create | Reusable warm-editorial Google Sign-In / Sign-Up CTA component with mode-aware copy, redirecting lock, and graceful unconfigured state. |
| `src/components/WelcomeEntryScreen.tsx` | Modify | Accept `initialMode?: AuthMode`; track `providersLoading` and `googleRedirecting`; render `GoogleAuthButton` in both `Sign In` and `Create Account` views. |
| `src/components/AuthAndApprovalGate.tsx` | Modify | Re-export `AUTH_ERROR_MESSAGES` / `getAuthErrorMessage` from `welcomeGate.ts`; render `GoogleAuthButton` in `AuthFormContent` (`AuthModal` & `AuthScreen`); disable form/dismissal while redirecting. |
| `src/App.tsx` | Modify | Parse both `auth_error` and `auth_mode` via `parseOAuthReturnParams()`; preserve active tab when routing OAuth errors to `WelcomeEntryScreen` or `AuthModal`. |

---

## 4. Data Model & Migrations

**No new SQL migration is required.**

The existing PostgreSQL schema (`server/migrations/001_init.sql` and `004_user_currency_preference.sql`) already contains all required columns and constraints:
- `users.google_sub TEXT UNIQUE` — links a Google OIDC subject identifier (`sub`) uniquely to one FinTrack user.
- `users.password_hash TEXT` — nullable, allowing Google-only users (`hasGoogle: true, hasPassword: false`) as well as dual-method users (`hasGoogle: true, hasPassword: true`).
- `users.email TEXT NOT NULL UNIQUE` — normalized lowercase email for account lookup/linking.
- `users.currency_symbol TEXT NOT NULL DEFAULT '€'` with `chk_users_currency_symbol` — populated from Guest Mode preference on first-time Google Sign-Up (validated before insert).

---

## 5. Interfaces & API Contracts

### 5.1 Shared Types (`src/types/finance.ts`)
```ts
export type AuthMode = 'signin' | 'signup';

export interface AuthProvidersResponse {
  googleEnabled: boolean;
}
```

### 5.2 Frontend API Client (`src/api.ts`)
```ts
getAuthProviders: () => request<AuthProvidersResponse>('/api/auth/providers'),
```

### 5.3 Pure Frontend Utilities (`src/utils/welcomeGate.ts`)
```ts
export const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: 'Google Sign-In is not enabled on this server yet.',
  google_access_denied: 'Google Sign-In was cancelled. You can try again or use email and password.',
  invalid_oauth_state: 'Google Sign-In session expired or was invalid. Please try again.',
  google_token_exchange_failed: 'Could not complete Google Sign-In. Please try again.',
  google_missing_token: 'Google Sign-In did not return an access token.',
  google_userinfo_failed: 'Could not verify your Google profile. Please try again.',
  google_unverified_email: 'Your Google account email must be verified to sign in.',
  google_account_conflict:
    'This email is already linked to a different Google account. Sign in with your email and password or contact the administrator.',
};

export function getAuthErrorMessage(code: string): string;

export function buildGoogleAuthUrl(params: {
  mode: AuthMode;
  inviteCode?: string | null;
  currencySymbol?: string | null;
}): string;
// Produces `/api/auth/google?mode=signin|signup[&invite=CODE][&currency=SYMBOL]`
// Omits empty/whitespace inviteCode or currencySymbol; always encodes query params via URLSearchParams.

export interface OAuthReturnParams {
  errorCode: string | null;
  errorMessage: string | null;
  authMode: AuthMode;
  cleanedSearch: string;
}

export function parseOAuthReturnParams(search: string): OAuthReturnParams;
// Extracts `auth_error` and `auth_mode` ('signin' | 'signup', defaulting to 'signin'),
// strips ONLY `auth_error` and `auth_mode` (preserving `invite` and any other params),
// and returns `cleanedSearch` (e.g., `?invite=ABCD1234` or `""`).
```

### 5.4 Backend REST Endpoints (`server/app.ts`)

#### `GET /api/auth/providers`
- **Auth:** Public (unauthenticated allowed).
- **Response (`200 OK`):** `{ "googleEnabled": boolean }`
- Returns `true` if and only if both `process.env.GOOGLE_CLIENT_ID?.trim()` and `process.env.GOOGLE_CLIENT_SECRET?.trim()` are non-empty. Never leaks client ID, secret, or internal server URLs.

#### `GET /api/auth/google`
- **Auth:** Public (browser top-level navigation).
- **Query Params (all optional, strictly sanitized):**
  - `mode`: `'signin' | 'signup'` (defaults to `'signin'`).
  - `invite`: trimmed uppercase string matching `VALIDATION_LIMITS.ID_PATTERN` and `length <= VALIDATION_LIMITS.FAMILY_ID_MAX_LENGTH` (otherwise `''`).
  - `currency`: validated via `validateCurrencySymbol`; invalid or omitted falls back to `DEFAULT_CURRENCY_SYMBOL`.
- **When Google OAuth is NOT configured:**
  - If the client accepts HTML (`req.accepts(['html', 'json']) === 'html'`): `302 Found` redirect to `/?auth_error=google_not_configured[&auth_mode=signup][&invite=CODE]`.
  - Otherwise (API/JSON caller): `501 Not Implemented` with `{ "error": "Google Sign-In is not configured on this server." }`.
- **When Google OAuth IS configured:**
  - Generates 24-byte random `nonce` (`base64url`) and PKCE pair (`codeVerifier` = 32 random bytes `base64url`; `codeChallenge` = `SHA-256(codeVerifier)` `base64url`).
  - Stores JSON `{ nonce, codeVerifier, invite, mode, currencySymbol }` in `HttpOnly`, `SameSite=Lax`, `Secure` (under HTTPS), 10-minute `patrimoine_oauth_state` cookie.
  - Redirects (`302`) to `https://accounts.google.com/o/oauth2/v2/auth` with:
    - `client_id`
    - `redirect_uri = ${getPublicAppUrl(req)}/api/auth/google/callback`
    - `response_type = 'code'`
    - `scope = 'openid email profile'`
    - `state = nonce`
    - `code_challenge = codeChallenge`
    - `code_challenge_method = 'S256'`
    - `prompt = 'select_account'`

#### `GET /api/auth/google/callback`
- **Auth:** Public (OAuth redirect target from Google).
- **Cookie cleanup:** Always clears `patrimoine_oauth_state` immediately upon reading it (single-use).
- **Error redirect helper:** Only redirects to relative path `/` with strictly sanitized query parameters (`auth_error`, optional `auth_mode`, optional `invite`). Never accepts client-supplied redirect targets.
- **Step-by-step flow:**
  1. If unconfigured -> redirect `/?auth_error=google_not_configured`.
  2. Parse `patrimoine_oauth_state` cookie (`nonce`, `codeVerifier`, `invite`, `mode`, `currencySymbol`).
  3. If `req.query.error` is present (e.g. `access_denied`):
     - Verify `state` matches cookie nonce (if valid) and redirect `/?auth_error=google_access_denied[&auth_mode=...][&invite=...]`. If state is missing/invalid, redirect `invalid_oauth_state`.
  4. Validate `code`, `returnedState`, `parsedState?.nonce`, `parsedState?.codeVerifier`, and constant-time equality `safeEqualStrings(parsedState.nonce, returnedState)`. On failure -> redirect `invalid_oauth_state`.
  5. Exchange authorization code via `POST https://oauth2.googleapis.com/token` (10s timeout via `AbortSignal.timeout(10_000)`, wrapped in `try/catch`) including `code`, `client_id`, `client_secret`, `redirect_uri`, `grant_type=authorization_code`, and **`code_verifier: parsedState.codeVerifier`**.
     - Network error or non-2xx -> redirect `google_token_exchange_failed`.
     - Missing `access_token` -> redirect `google_missing_token`.
  6. Fetch user profile via `GET https://openidconnect.googleapis.com/v1/userinfo` with `Authorization: Bearer <access_token>` (10s timeout, wrapped in `try/catch`).
     - Network error or non-2xx -> redirect `google_userinfo_failed`.
  7. Strictly validate OIDC claims:
     - `typeof info.sub === 'string' && info.sub.trim().length > 0`
     - `typeof info.email === 'string'`
     - `info.email_verified === true` (strict boolean `true`)
     - `normalizedEmail = info.email.trim().toLowerCase()` matches `VALIDATION_LIMITS.EMAIL_PATTERN` and `<= VALIDATION_LIMITS.EMAIL_MAX_LENGTH`.
     - On failure -> redirect `google_unverified_email`.
  8. Transactional login / linking / sign-up inside `withTransaction(pool, ...)`:
     - **Path A (Returning Google User):** `SELECT * FROM users WHERE google_sub = $1 FOR UPDATE`. If found -> create session and return.
     - **Path B (Existing Email User Linking):** `SELECT * FROM users WHERE LOWER(email) = $1 FOR UPDATE`. If found:
       - If `row.google_sub === null`: `UPDATE users SET google_sub = $1, updated_at = NOW() WHERE uid = $2`, create session and return.
       - If `row.google_sub !== info.sub`: abort and redirect `google_account_conflict` (never overwrite another Google identity).
     - **Path C (New User Sign-Up):**
       - Call `shouldBootstrapAdmin(client)` (acquires `pg_advisory_xact_lock(72839104)`).
       - Re-check `google_sub` and `LOWER(email)` under the advisory lock to make simultaneous duplicate callbacks race-free (if now found, follow Path A/B).
       - Otherwise insert new user (`role = isAdminBootstrap ? 'admin' : 'user'`, `status = isAdminBootstrap ? 'approved' : 'pending'`, `password_hash = NULL`, `google_sub = info.sub`, `display_name`, `currency_symbol = safeCurrencySymbol`) and create session.
  9. Set `HttpOnly` session cookie (`setSessionCookie(req, res, sessionToken)`) and redirect `302` to `/` (or `/?invite=<encodedInvite>` if `parsedState.invite` is present).

### 5.5 Testability Hook (`server/app.ts`)
```ts
export interface CreateAppOptions {
  staticDir?: string;
  oauthFetch?: typeof fetch;
}
```
Defaults to `globalThis.fetch` in production; allows deterministic end-to-end Google OAuth integration testing in `server/app.test.ts` without touching live external Google servers or mutating global `fetch`.

---

## 6. Frontend UX & Visual Specification

### 6.1 Shared Component (`src/components/GoogleAuthButton.tsx`)
- Renders across **all three auth surfaces** (`WelcomeEntryScreen`, `AuthModal`, `AuthScreen`) and **both modes** (`Sign In` and `Create Account`).
- **Placement:** Rendered **above** the email/password form on `WelcomeEntryScreen`, `AuthModal`, and `AuthScreen`, followed by a subtle horizontal divider (`or continue with email`).
- **Mode-Aware Button Copy:**
  - `mode === 'signin'`: **`Sign in with Google`** (when redirecting: `Redirecting to Google...`)
  - `mode === 'signup'`: **`Sign up with Google`** (when redirecting: `Redirecting to Google...`)
- **Visual Design (Warm Editorial Palette):**
  - Full-width button with official 4-color Google `"G"` SVG (`16×16`).
  - Configured (`googleEnabled === true`): `bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-sm font-medium` (`rounded-lg` on `WelcomeEntryScreen`, sharp editorial borders on `AuthModal`/`AuthScreen`).
  - Loading providers (`providersLoading === true`): rendered visibly in disabled neutral state (`opacity-60 cursor-wait`) to prevent layout jump.
  - Unconfigured (`!providersLoading && !googleEnabled`): rendered visibly as `disabled` with muted warm styling (`bg-[#FAF8F5] border border-[#E5E0D8] text-[#57534E] opacity-75 cursor-not-allowed`) and `aria-describedby` linked to a calm inline caption directly below:
    > `Google Sign-In is not configured on this server yet.`
- **Redirecting Lock:** Clicking an enabled Google button immediately invokes `onRedirectStart()` so all form inputs, submit buttons, mode toggles, guest CTA, and modal close controls (`Escape`/backdrop/X) lock during browser navigation.
- **Accessibility:** Semantic `<button type="button">`, `aria-hidden="true"` on the SVG icon, `aria-describedby` linking to the unconfigured caption when disabled, and `role="alert"` on all returned OAuth error banners.

### 6.2 Post-OAuth User Journeys
1. **First User on Fresh Server (`Sign up with Google` or `Sign in with Google`):**
   - Server bootstraps `role = 'admin', status = 'approved'`.
   - Browser returns to `/`, `bootstrapSession()` loads `user`, automatically syncs any local Guest Mode data (`POST /api/sync/guest-data`), and enters the Dashboard.
2. **Subsequent New User (`Sign up with Google`):**
   - Server creates `role = 'user', status = 'pending'`.
   - Browser returns to `/`, `App.tsx` routes to `ApprovalGateScreen` while preserving any local Guest Mode data untouched until Admin approval.
3. **Returning Approved User (`Sign in with Google`):**
   - Server matches `google_sub` (or links matching verified email if `google_sub IS NULL`).
   - Browser returns to `/`, syncs any local Guest Mode data automatically, and opens Dashboard (or Family Space if `?invite=CODE` was preserved and user has no family yet).
4. **OAuth Error / User Cancellation:**
   - Browser returns to `/?auth_error=<code>&auth_mode=<signin|signup>[&invite=CODE]`.
   - `App.tsx` strips `auth_error` and `auth_mode` from the address bar via `history.replaceState` (preserving `invite`), and displays the localized error inline on `WelcomeEntryScreen` (or inside `AuthModal` when in Guest Dashboard) on the exact `Sign In` / `Create Account` tab the user started from.

---

## 7. Security & Concurrency Rules

1. **PKCE (`S256`) + CSRF `state`:** Every OAuth round-trip binds a 192-bit random `state` nonce and a 256-bit PKCE `code_verifier` inside an `HttpOnly`, `SameSite=Lax`, 10-minute cookie (`Secure` when `req.secure` or first `X-Forwarded-Proto` hop is `https`), verified with `crypto.timingSafeEqual` and cleared immediately on callback.
2. **Verified Email Requirement:** Strictly requires `info.email_verified === true` (boolean) and valid email format before linking or creating any user.
3. **Account Takeover / Conflict Prevention:** Email-based linking only populates `google_sub` when `google_sub IS NULL`. If the email already belongs to a different `google_sub`, callback fails closed with `google_account_conflict`.
4. **Admin Bootstrap & Approval Gate Invariant:** Only the very first user in `users` becomes an approved Admin (serialized via `pg_advisory_xact_lock(72839104)`). All subsequent Google sign-ups start `status = 'pending'`, and financial APIs remain blocked with `403 Forbidden` until approved.
5. **Deadlock & Race-Free Concurrency:** Existing-user lookups use `FOR UPDATE`; new-user creation acquires advisory lock `72839104` only when no row locks are held, then re-checks `google_sub` and `LOWER(email)` before `INSERT` to prevent concurrent double-callback unique violations (`23505`).
6. **No Open Redirects & No Secret Leakage:** Callback redirects exclusively to `/` with allowlisted error codes and validated `auth_mode`/`invite`. `GET /api/auth/providers` exposes only `{ googleEnabled: boolean }`. Startup logs never print `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET`.
7. **Reverse Proxy URL Accuracy:** `getPublicAppUrl(req)` prefers trimmed `APP_URL` (with trailing slashes stripped); otherwise uses the first comma-delimited value of `X-Forwarded-Proto` and `X-Forwarded-Host` (falling back to `req.protocol` and `Host`), ensuring accurate redirect URIs behind Caddy or Nginx.

---

## 8. Edge Cases & Error Handling

| Scenario | Expected Behavior |
| --- | --- |
| `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` missing or whitespace-only | `GET /api/auth/providers` returns `{ googleEnabled: false }`. UI displays disabled Google button + helper caption. Direct HTML hit to `/api/auth/google` redirects to `/?auth_error=google_not_configured`; JSON client receives `501`. |
| User clicks Cancel on Google consent screen (`?error=access_denied`) | Callback clears state cookie and redirects to `/?auth_error=google_access_denied&auth_mode=...`. UI displays friendly cancellation alert on the original tab. |
| Missing, expired, or tampered `state` cookie | Callback clears state cookie and redirects to `/?auth_error=invalid_oauth_state`. No token exchange attempted. |
| Google token endpoint or userinfo endpoint returns 4xx/5xx or times out (>10s) | Caught cleanly; redirects to `/?auth_error=google_token_exchange_failed` or `google_userinfo_failed`. Never renders raw `500` JSON. |
| Google returns `email_verified: false` (or non-boolean) | Rejects with `/?auth_error=google_unverified_email`. No user created, no account linked, no session issued. |
| Existing email/password user signs in with Google (same verified email, `google_sub IS NULL`) | Links `google_sub`, preserves `password_hash`, `role`, `status`, and `currency_symbol`, signs user in (`hasGoogle: true, hasPassword: true`). |
| Existing email user already linked to a different `google_sub` | Rejects with `/?auth_error=google_account_conflict`. Existing `google_sub` is not overwritten; no session issued. |
| Returning Google user changes ledger email in User Panel, then signs in with Google again | Matched by `google_sub` (Path A) — signs in seamlessly without creating a duplicate account. |
| Guest user with custom currency (`$`) signs up with Google | `currency=$` stored in state cookie, validated server-side, saved to new user's `currency_symbol`. Ignored for existing users. |
| Guest user with local `localStorage` accounts signs in with Google | Approved user auto-syncs local records via `POST /api/sync/guest-data`; pending user keeps local records safely preserved until approved. |
| Family invite `?invite=CODE` active when clicking Google | `invite` preserved across OAuth state cookie -> callback redirect `/?invite=CODE` -> Family tab opens post-approval. |

---

## 9. Server & Google Cloud Console Setup Runbook (for `DEPLOYMENT.md`)

Because Google OAuth 2.0 requires credentials bound to the deployment domain, the server administrator enables live Google Sign-In/Sign-Up with the following one-time steps:

1. **Google Cloud Console → APIs & Services → OAuth consent screen**
   - Choose **External** (or Internal for Google Workspace), enter app name (`FinTrack`), support email, and developer contact email.
   - Add scopes: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`.
   - Publish the app (or add allowed test users while in Testing mode).
2. **Google Cloud Console → APIs & Services → Credentials → Create Credentials → OAuth client ID**
   - Application type: **Web application**.
   - **Authorized JavaScript origins:**
     - Production: `https://finance.example.com` (e.g. `https://finance.dzmitry-butramyou.com`)
     - Local dev (optional): `http://localhost:3000`
   - **Authorized redirect URIs:**
     - Production: `https://finance.example.com/api/auth/google/callback`
     - Local dev (optional): `http://localhost:3000/api/auth/google/callback`
3. **Update `/var/www/patrimoine-eur/.env` (`chmod 600`):**
   ```env
   APP_URL="https://finance.example.com"
   GOOGLE_CLIENT_ID="your-client-id.apps.googleusercontent.com"
   GOOGLE_CLIENT_SECRET="your-client-secret"
   ```
4. **Restart and verify:**
   ```bash
   sudo systemctl restart patrimoine-eur
   journalctl -u patrimoine-eur -n 20 --no-pager
   # Expect: Google OAuth: enabled (callback https://finance.example.com/api/auth/google/callback)
   ```

---

## 10. Testing & Acceptance Criteria

### 10.1 Unit Tests (`src/utils/welcomeGate.test.ts` — `npm run test:unit`)
- `getAuthErrorMessage`: returns exact friendly copy for all 8 error codes (`google_not_configured`, `google_access_denied`, `invalid_oauth_state`, `google_token_exchange_failed`, `google_missing_token`, `google_userinfo_failed`, `google_unverified_email`, `google_account_conflict`) and fallback copy for unknown codes.
- `buildGoogleAuthUrl`: constructs `/api/auth/google?mode=signin`, `/api/auth/google?mode=signup`, appends encoded `invite` and `currency` when provided, omits blank/null params.
- `parseOAuthReturnParams`: extracts `auth_error` and `auth_mode` (`signin` / `signup`), defaults invalid `auth_mode` to `'signin'`, strips `auth_error` & `auth_mode` while preserving `?invite=CODE` and other query params.

### 10.2 PostgreSQL API Integration Tests (`server/app.test.ts` — `npm run test:api`)
Add a dedicated test block `"Google OAuth 2.0: providers, PKCE S256, sign-up, login, linking, conflict & error handling"`:
1. **Unconfigured & whitespace env vars:**
   - Unset or whitespace-only `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` -> `GET /api/auth/providers` returns `{ googleEnabled: false }`.
   - `GET /api/auth/google` with `Accept: text/html` -> `302` redirect to `/?auth_error=google_not_configured` (preserving `auth_mode=signup` & `invite`).
   - `GET /api/auth/google` with `Accept: application/json` -> `501` JSON error.
2. **Authorization redirect & PKCE (`S256`):**
   - Configured env vars -> `GET /api/auth/providers` returns `{ googleEnabled: true }`.
   - `GET /api/auth/google?mode=signup&invite=FAM12345&currency=$` -> `302` to `accounts.google.com/o/oauth2/v2/auth` containing `client_id`, `redirect_uri`, `response_type=code`, `scope=openid email profile`, `state`, `prompt=select_account`, `code_challenge`, `code_challenge_method=S256`, and `HttpOnly` `patrimoine_oauth_state` cookie.
   - Multi-proxy `X-Forwarded-Proto: https, http` + `X-Forwarded-Host: finance.example.com, internal` resolves `https://finance.example.com/api/auth/google/callback` when `APP_URL` is unset.
3. **First-user Google Sign-Up (Admin Bootstrap + Currency + Invite + PKCE verification):**
   - Callback validates PKCE `code_verifier` sent in token request matches `SHA-256(code_verifier) === code_challenge`.
   - Creates first user as `role: 'admin', status: 'approved', hasGoogle: true, hasPassword: false, currencySymbol: '$'`, sets session cookie, clears OAuth state cookie, redirects to `/?invite=FAM12345`.
4. **Second-user Google Sign-Up (Pending Approval Gate):**
   - Creates second user as `role: 'user', status: 'pending'`; `/api/state` returns `403`.
5. **Returning Google Sign-In (`google_sub` match):**
   - Signing in again with the same `sub` (even if user changed email) logs into the existing user without creating a duplicate row or overwriting `currencySymbol`.
6. **Existing Email/Password Account Linking & Conflict Protection:**
   - Email/password user (`google_sub IS NULL`) signs in with Google (matching verified email) -> links `google_sub`, preserves `hasPassword: true`, sets `hasGoogle: true`, issues valid session.
   - Another Google `sub` claiming the same already-linked email -> redirects `/?auth_error=google_account_conflict`, does NOT overwrite `google_sub`, issues NO session.
7. **Security & Error Paths:**
   - Tampered/missing `state` -> `/?auth_error=invalid_oauth_state`, clears cookie.
   - User cancelled (`?error=access_denied&state=...`) -> `/?auth_error=google_access_denied&auth_mode=signup`.
   - Unverified email (`email_verified: false` and string `"true"`) -> `/?auth_error=google_unverified_email`, zero users created.
   - Upstream token failure (HTTP 500 or rejected fetch promise) -> `/?auth_error=google_token_exchange_failed` (never 500 JSON).
   - Upstream userinfo failure (HTTP 500 or rejected fetch promise) -> `/?auth_error=google_userinfo_failed`.

### 10.3 Browser E2E Verification & Acceptance Criteria
- `npm run lint`, `npm test`, and `npm run build` all pass with zero errors.
- On `WelcomeEntryScreen` (`Sign In` view): **`Sign in with Google`** button is visibly rendered above the email form.
- Toggling to `Create Account` on `WelcomeEntryScreen`: button label updates to **`Sign up with Google`**.
- Entering Guest Mode and opening `AuthModal` via `Sign In` -> **`Sign in with Google`** is visible; switching to `Create Account` tab -> **`Sign up with Google`** is visible.
- When `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are NOT set: button renders visibly in disabled state with `"Google Sign-In is not configured on this server yet."` helper note (no hidden feature, no broken navigation).
- When `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` ARE set: clicking `Sign in with Google` / `Sign up with Google` locks controls (`Redirecting to Google...`) and initiates the `/api/auth/google?mode=...` PKCE OAuth redirect.
- Returning with `/?auth_error=google_access_denied&auth_mode=signup` strips query params from the URL, opens the `Create Account` tab, and shows the inline alert banner cleanly.

---

## 11. Open Design Decisions

1. **Unconfigured State Presentation (`googleEnabled === false`):** Keep the Google button visibly rendered in a disabled state with the inline caption `"Google Sign-In is not configured on this server yet."` (recommended), OR render it clickable so clicking surfaces an inline setup error banner?
2. **Button Placement on `WelcomeEntryScreen`:** Place the Google button **above** the email/password form (matching `AuthModal` and standard SaaS login/signup screens, recommended), OR place it **below** the email/password form on `WelcomeEntryScreen`?
