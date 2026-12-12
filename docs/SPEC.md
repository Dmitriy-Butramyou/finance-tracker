# Feature Specification: First-Visit Welcome / Start Mode Selection Page

## 1. Goal & Scope

### Goal
Provide first-time unauthenticated visitors (who have no active session and no locally stored Guest Mode data in `localStorage`) with a calm, warm-editorial split-card **Welcome / Start Mode Selection** screen (`WelcomeEntryScreen`) modeled directly on the attached reference design (`1797082327769.jpg`). Visitors can either:
1. Enter **Guest Mode** immediately with one click (`Continue in Guest Mode →`), or
2. **Sign In** / **Create Account** directly on the same page (via email/password, or Google OAuth when configured on the server).

Returning visitors who already have an authenticated session or existing local Guest Mode records bypass this screen seamlessly with zero layout flash.

### Explicit Non-Goals
- No backend API changes, new endpoints, or PostgreSQL schema migrations (all authentication, approval-gate, Google OAuth, and guest-sync endpoints in `server/app.ts` are reused verbatim).
- No password-reset / `"Forgot password?"` email delivery flow (inspected `server/app.ts` and `server/auth.ts`: no reset token table, SMTP sender, or `/api/auth/forgot-password` endpoint exists; therefore the dead `"Forgot password?"` link shown in the mockup is intentionally omitted).
- No changes to existing `AuthModal` (still used when a Guest Mode Dashboard user clicks `Sign In` / `Create Account`), `ApprovalGateScreen`, `GuestModeViews`, or `LocalStorageRepository` storage schema.
- No new runtime or dev dependencies in `package.json`.

---

## 2. Current Codebase Analysis

| File | Current State | Impact of This Feature |
| --- | --- | --- |
| `src/App.tsx` | Bootstraps via `api.getMe()` (`authReady` gate at L932). If `userProfile` is `pending`/`rejected`, renders `ApprovalGateScreen` (L945). Otherwise renders the full dashboard immediately (even for first-time guests with empty `localStorage`). Parses `?auth_error=` on mount (L249) and unconditionally calls `openAuthModal(...)`. Subscribes to cross-tab `storage` events (L423). | Introduce `guestModeEntered` session flag + `resolveAppEntryGate()` gate check; render `WelcomeEntryScreen` when `entryGate === 'welcome'`; route `?auth_error=` inline into `WelcomeEntryScreen` when on the welcome screen vs. `AuthModal` when on the Guest Dashboard; preserve smooth transitions across sign-out, 401 expiry, account deletion, cross-tab storage writes, and clearing/deleting local records. |
| `src/components/AuthAndApprovalGate.tsx` | Exports `getAuthErrorMessage`, `AuthModal`, `ApprovalGateScreen`, and legacy unused `AuthScreen`. `ApprovalGateScreen` already adjusts its sign-out button copy (`Sign Out to Guest Mode` vs. `Sign Out`) based on `guestSummary`. | No breaking edits needed (reuses exported `getAuthErrorMessage` directly). |
| `src/components/GuestModeViews.tsx` | Exports `GuestModeBanner`, `SyncStatusBanner`, `GuestFamilyPromptSection`, `GuestUserPanelSection`. | Unchanged. |
| `src/repositories/localStorageRepository.ts` | Provides `hasGuestData()`, `getGuestSummary()` (including `isStorageDegraded`), `consumeCorruptedDataWarning()`, `reloadFromStorage()`, `clearGuestData()`. | Unchanged; already exposes every signal required by the Welcome Screen gate. |
| `src/types/finance.ts` | Defines `VALIDATION_LIMITS`, `UserProfile`, `GuestDataSummary`, `ApprovalStatus`. | Unchanged. |
| `src/api.ts` | Exposes `api.getAuthProviders()`, `api.login()`, `api.register()`, `api.getMe()`, `api.logout()`. | Unchanged. |
| `server/app.ts` & `server/auth.ts` | Handles `/api/auth/providers`, `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/google*`. Confirmed **no** password-reset route exists. | Unchanged. |

---

## 3. Target File Plan & Strictly Non-Overlapping Engineer Slices

Files are partitioned into **two strictly disjoint ownership slices** so parallel `engineer` subagents never touch the same file:

### Slice 1 — Entry Gate Helper, Validation Utility, Unit Tests & `WelcomeEntryScreen` UI
| File | Action | Responsibility |
| --- | --- | --- |
| `src/utils/welcomeGate.ts` | Create | Export pure `resolveAppEntryGate(state)` state-gate resolver (`'loading' \| 'approval_gate' \| 'welcome' \| 'workspace'`) and `validateEmailAuthInput(input)` enforcing `VALIDATION_LIMITS` parity. Uses `.ts` relative import (`../types/finance.ts`) so both Vite and `node --experimental-strip-types --test` resolve it cleanly. |
| `src/utils/welcomeGate.test.ts` | Create | Node native unit tests covering every branch of `resolveAppEntryGate` and `validateEmailAuthInput` boundary cases. |
| `src/components/WelcomeEntryScreen.tsx` | Create | Implement the warm-editorial split-card Welcome Screen matching mockup `1797082327769.jpg` (top minimal header, Left Guest Mode card, Right Sign In / Create Account card, Google OAuth when enabled, `?invite=` callout, inline `role="alert"` error display, degraded-storage amber notice, optional dismissible top notice banner). |
| `package.json` | Modify | Update `"test:unit"` script to include `src/utils/welcomeGate.test.ts` alongside `src/utils/formatters.test.ts` and `src/repositories/localStorageRepository.test.ts`. |

### Slice 2 — `App.tsx` Entry Gate Integration & Session Transitions
| File | Action | Responsibility |
| --- | --- | --- |
| `src/App.tsx` | Modify | Add `guestModeEntered` and `oauthAuthError` state; evaluate `resolveAppEntryGate()`; render `<WelcomeEntryScreen />` for `'welcome'`; handle `handleEnterGuestMode`, boot-time returning-guest flag, cross-tab `storage` transition, `?auth_error=` routing (inline on Welcome Screen vs. `AuthModal` on Guest Dashboard), and clean resets on `handleSignOut`, `handleDeleteUserAccount`, and `401`/`403` session invalidation. |

> **Parallel Execution Contract:** Slice 2 imports `resolveAppEntryGate` from `./utils/welcomeGate` and `WelcomeEntryScreen` from `./components/WelcomeEntryScreen` using the exact TypeScript signatures specified in Section 5. Once both slices finish, run `npm run lint && npm test && npm run build`.

---

## 4. Data Model & Migrations

**None.** This is a strictly client-side presentation and entry-flow feature. No PostgreSQL migrations, schema changes, or `localStorage` schema version bumps are required (`patrimoine_eur_guest_v1` remains unchanged).

---

## 5. Interfaces & Component Contracts

### 5.1 Pure Gate & Validation Helpers (`src/utils/welcomeGate.ts`)

```ts
import { VALIDATION_LIMITS, type ApprovalStatus } from '../types/finance.ts';

export type AppEntryGate = 'loading' | 'approval_gate' | 'welcome' | 'workspace';

export interface EntryGateInput {
  authReady: boolean;
  userStatus: ApprovalStatus | null;
  hasGuestData: boolean;
  guestModeEntered: boolean;
}

/**
 * Pure deterministic resolver for the top-level screen rendered by App.tsx.
 * - Loading always wins until initial /api/auth/me bootstrap finishes (prevents welcome flash).
 * - Authenticated users never see the welcome screen ('approved' -> workspace, else approval_gate).
 * - Unauthenticated users with no local guest data who have not yet entered Guest Mode see 'welcome'.
 * - Returning guests with local data or guests who clicked "Continue in Guest Mode" enter 'workspace'.
 */
export function resolveAppEntryGate(input: EntryGateInput): AppEntryGate {
  if (!input.authReady) {
    return 'loading';
  }
  if (input.userStatus !== null) {
    return input.userStatus === 'approved' ? 'workspace' : 'approval_gate';
  }
  if (!input.hasGuestData && !input.guestModeEntered) {
    return 'welcome';
  }
  return 'workspace';
}

export interface EmailAuthValidationInput {
  mode: 'signin' | 'signup';
  email: string;
  password: string;
  displayName: string;
}

/**
 * Validates email/password auth fields against VALIDATION_LIMITS.
 * Returns a user-facing error message or null when valid.
 */
export function validateEmailAuthInput(input: EmailAuthValidationInput): string | null {
  const trimmedEmail = input.email.trim();
  const trimmedName = input.displayName.trim();

  if (
    !trimmedEmail ||
    trimmedEmail.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH ||
    !VALIDATION_LIMITS.EMAIL_PATTERN.test(trimmedEmail)
  ) {
    return 'Please enter a valid email address.';
  }

  if (input.mode === 'signup') {
    if (
      !trimmedName ||
      trimmedName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH
    ) {
      return 'Please provide your full name (1–100 characters).';
    }
    if (
      input.password.length < VALIDATION_LIMITS.PASSWORD_MIN_LENGTH ||
      input.password.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH
    ) {
      return `Password must be between ${VALIDATION_LIMITS.PASSWORD_MIN_LENGTH} and ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`;
    }
  } else {
    if (input.password.length < 1) {
      return 'Please enter your password.';
    }
    if (input.password.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH) {
      return `Password cannot exceed ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`;
    }
  }

  return null;
}
```

### 5.2 `WelcomeEntryScreen` Component Contract (`src/components/WelcomeEntryScreen.tsx`)

```ts
export interface WelcomeEntryScreenProps {
  guestSummary: GuestDataSummary;
  pendingInviteCode: string | null;
  initialError?: string;
  noticeMessage?: string | null;
  onDismissNotice?: () => void;
  onClearInitialError?: () => void;
  onContinueAsGuest: () => void;
  onAuthSuccess: (user: UserProfile) => void;
}
```

#### Visual & Structural Specification (Faithful to Mockup `1797082327769.jpg`)

1. **Page Shell & Top Header Bar:**
   - Outer container: `min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col`.
   - Top header: `<header className="w-full bg-white border-b border-[#E5E0D8] px-6 py-4 flex items-center">`.
     - Single brand wordmark: `<span className="font-display text-lg font-semibold tracking-tight text-[#18181B]">Patrimoine EUR</span>`.
     - No extra header links or buttons (clean minimal bar matching mockup).
   - Optional top notice banner (rendered directly beneath `<header>` ONLY when `noticeMessage` is truthy — e.g., corrupted `localStorage` JSON recovery or backend connectivity issue):
     - `<div role="alert" className="bg-[#FEE2E2] border-b border-[#B91C1C]/30 text-[#B91C1C] px-6 py-2.5 text-xs flex items-center justify-between">` with `Dismiss` button calling `onDismissNotice`.

2. **Main Split-Card Grid:**
   - `<main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 flex">`.
   - Grid wrapper: `<div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">`.
   - Both panels are equal-height white cards:
     - `bg-white border border-[#E5E0D8] rounded-xl px-6 py-10 sm:px-10 sm:py-14 lg:px-14 lg:py-16 flex flex-col items-center justify-center`.
   - Each card centers an inner column `w-full max-w-sm` with left-aligned typography (matching the serene whitespace and proportions of `1797082327769.jpg`).

3. **Left Card — Guest Mode (`<section aria-labelledby="welcome-guest-heading">`):**
   - Eyebrow row: `<div className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-[#57534E]">` with `<HardDrive className="w-3.5 h-3.5 text-[#57534E] shrink-0" aria-hidden="true" />` + `<span>LOCAL SESSION</span>`.
   - Heading: `<h1 id="welcome-guest-heading" className="font-display text-3xl sm:text-[34px] font-semibold tracking-tight text-[#18181B] mt-3 leading-tight">Guest Mode</h1>`.
   - Subtitle: `<p className="text-sm text-[#57534E] leading-relaxed mt-3">Your data is saved locally in this browser. Sign in or create an account to back up and sync your ledger.</p>`.
   - 3-item checkmark list (`<ul className="mt-7 space-y-3 text-sm text-[#18181B]">`), each `<li>` with `<Check className="w-4 h-4 text-[#57534E] shrink-0 mt-0.5" aria-hidden="true" />`:
     1. `Immediate access — no account required`
     2. `Data saved 100% locally on your browser`
     3. `Back up or sync to the cloud anytime later`
   - Conditional Degraded-Storage Warning (rendered only when `guestSummary.isStorageDegraded === true`):
     - `<div role="status" className="mt-6 rounded-lg bg-[#FEF3C7]/60 border border-[#B45309]/30 p-3 text-xs text-[#92400E] flex items-start gap-2 leading-relaxed">` with `AlertTriangle` icon:
       `"Browser local storage is blocked — records will exist only for this tab session and will not survive reload."`
   - Primary CTA Button (`mt-7`):
     - `type="button"`, disabled while Right Card auth request is in flight (`disabled={loading}`).
     - Classes: `w-full py-3 px-4 rounded-lg bg-[#0F5338] hover:bg-[#0A3D28] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`.
     - Content: `<span>Continue in Guest Mode</span>` + `<ArrowRight className="w-4 h-4" aria-hidden="true" />`.
     - Clicking invokes `onContinueAsGuest()`.
   - Muted Caption underneath (`mt-3 text-center text-xs text-[#78716C]`):
     - `Your ledger remains confidential on this device.`

4. **Right Card — Sign In / Create Account (`<section aria-labelledby="welcome-auth-heading">`):**
   - Local state:
     - `mode`: `'signin' | 'signup'` (default `'signin'`)
     - `email`, `password`, `displayName` (`string`)
     - `loading` (`boolean`)
     - `googleEnabled` (`boolean`, fetched once on mount via `api.getAuthProviders()`, defaulting cleanly to `false` on failure with `mounted` cleanup)
     - `errorMsg` (`string | null`, initialized from `initialError ?? null` and synced whenever `initialError` becomes a new non-empty string)
   - Heading: `<h2 id="welcome-auth-heading" className="font-display text-3xl sm:text-[34px] font-semibold tracking-tight text-[#18181B] leading-tight">{mode === 'signin' ? 'Sign In' : 'Create Account'}</h2>`.
   - Subtitle (`mt-3 text-sm text-[#57534E] leading-relaxed`):
     - `signin`: `Access your account to sync your ledger and portfolio across devices.`
     - `signup`: `Create an account to back up and sync your ledger. New accounts require administrator approval.`
   - Conditional Family Invite Callout (rendered when `pendingInviteCode` is truthy):
     - `<div className="mt-5 rounded-lg bg-[#F3F0EA] border border-[#E5E0D8] p-3 text-xs text-[#18181B] leading-relaxed">` showing `Family invitation detected:` + `<span className="font-mono font-semibold text-[#0F5338]">{pendingInviteCode}</span>` + ` — sign in or create an account to join this Family workspace.`
   - Conditional Inline Error Alert (rendered when `errorMsg` is truthy):
     - `<div role="alert" className="mt-5 rounded-lg bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs leading-relaxed">{errorMsg}</div>`.
   - Form (`<form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">`):
     - `Full Name` (only when `mode === 'signup'`):
       - Label `htmlFor="welcome-display-name"`: `Full Name`
       - Input: `id="welcome-display-name"`, `type="text"`, `required`, `autoComplete="name"`, `maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}`, `placeholder="e.g. Clara Beaumont"`, classes `w-full px-3.5 py-2.5 bg-white border border-[#E5E0D8] rounded-lg text-sm text-[#18181B] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#0F5338]`.
     - `Email Address`:
       - Label `htmlFor="welcome-email"`: `Email Address`
       - Input: `id="welcome-email"`, `type="email"`, `required`, `autoComplete="email"`, `maxLength={VALIDATION_LIMITS.EMAIL_MAX_LENGTH}`, `placeholder="name@example.com"`, same crisp input styling.
     - `Password`:
       - Label `htmlFor="welcome-password"`: `Password` (no dead `"Forgot password?"` link).
       - Input: `id="welcome-password"`, `type="password"`, `required`, `autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}`, `minLength={mode === 'signup' ? VALIDATION_LIMITS.PASSWORD_MIN_LENGTH : 1}`, `maxLength={VALIDATION_LIMITS.PASSWORD_MAX_LENGTH}`, `placeholder={mode === 'signup' ? 'Minimum 8 characters' : '••••••••'}`, same crisp input styling.
     - Primary Submit Button (`type="submit"`, `disabled={loading}`):
       - Classes: `w-full py-3 px-4 rounded-lg bg-[#0F5338] hover:bg-[#0A3D28] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`.
       - Label:
         - Loading: `mode === 'signin' ? 'Signing In...' : 'Creating Account...'`
         - Idle: `mode === 'signin' ? 'Sign In' : 'Create Account'` + `<ArrowRight className="w-4 h-4" aria-hidden="true" />`.
     - Submission behavior:
       1. Validates via `validateEmailAuthInput({ mode, email, password, displayName })`. On error, sets `errorMsg` and aborts without network call.
       2. Calls `api.login({ email: trimmedEmail, password })` or `api.register({ email: trimmedEmail, password, displayName: trimmedName })`.
       3. On success: invokes `onAuthSuccess(res.user)`.
       4. On error: sets `errorMsg(err instanceof Error ? err.message : 'Authentication failed.')` without wiping user inputs.
   - Conditional Google OAuth Section (rendered ONLY when `googleEnabled === true`):
     - Subtle divider: `<div className="relative flex py-1 items-center my-5">` with `or` centered between `border-t border-[#E5E0D8]` rules.
     - Button: `w-full py-2.5 px-4 rounded-lg bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-sm font-medium inline-flex items-center justify-center gap-3 transition-colors cursor-pointer disabled:opacity-50` with Google `G` SVG + `Continue with Google`.
     - Clicking navigates to `/api/auth/google${pendingInviteCode ? `?invite=${encodeURIComponent(pendingInviteCode)}` : ''}`.
   - Bottom Mode Toggle (`mt-5 text-center text-xs text-[#57534E]`):
     - `mode === 'signin'`: `Don't have an account?` + `<button type="button" disabled={loading} onClick={...} className="ml-1 font-semibold text-[#0F5338] hover:underline cursor-pointer disabled:opacity-50">Create Account</button>`.
     - `mode === 'signup'`: `Already have an account?` + `<button type="button" disabled={loading} onClick={...} className="ml-1 font-semibold text-[#0F5338] hover:underline cursor-pointer disabled:opacity-50">Sign In</button>`.
     - Switching modes clears `errorMsg` and invokes `onClearInitialError?.()`, while keeping any typed `email` intact for convenience.

---

## 6. Exact Display Conditions & State Transition Matrix (`src/App.tsx`)

### 6.1 State Variables in `MainFinanceTracker`
- Existing: `authReady`, `userProfile`, `guestSummary`, `errorBanner`, `pendingInviteCode`, `authModalOpen`, `authModalMode`, `authModalInitialError`.
- Derived: `const hasGuestData = guestSummary.accountCount > 0 || guestSummary.entryCount > 0;`
- Added:
  - `const [guestModeEntered, setGuestModeEntered] = useState(false);`
  - `const [oauthAuthError, setOauthAuthError] = useState<string | null>(null);`
- Derived gate:
  ```ts
  const entryGate = resolveAppEntryGate({
    authReady,
    userStatus: userProfile ? userProfile.status : null,
    hasGuestData,
    guestModeEntered,
  });
  ```

### 6.2 Complete State Transition Table

| Scenario / Trigger | `authReady` | `userProfile` | `hasGuestData` | `guestModeEntered` | Resulting Screen & Behavior |
| --- | --- | --- | --- | --- | --- |
| **1. Initial bootstrap in flight** | `false` | `null` | any | `false` | `'loading'` — existing loading card (`Verifying security credentials & ledger state...`). Zero welcome-screen flash for logged-in users or returning guests. |
| **2. First-time visitor (no session, empty `localStorage`)** | `true` | `null` | `false` | `false` | `'welcome'` — renders `<WelcomeEntryScreen />`. |
| **3. Returning guest (no session, existing `localStorage` data)** | `true` | `null` | `true` | set `true` on boot | `'workspace'` — skips `WelcomeEntryScreen` directly into Guest Mode Dashboard. Setting `guestModeEntered = true` on boot guarantees deleting their last account during this session won't abruptly kick them back to `WelcomeEntryScreen`. |
| **4. First-time visitor clicks `Continue in Guest Mode →`** | `true` | `null` | `false` | `true` | `'workspace'` — enters empty Guest Mode Dashboard (`GuestModeBanner` visible, `oauthAuthError` cleared). Once they create an account/entry, `hasGuestData` becomes `true`, so subsequent page reloads also skip `WelcomeEntryScreen`. |
| **5. Visitor signs in / registers on `WelcomeEntryScreen`** | `true` | `UserProfile` | `false` | unchanged (`false`) | `handleAuthSuccess(user)` clears `oauthAuthError`/`errorBanner`. First-user Admin or existing approved user -> `'workspace'` (authenticated dashboard). 2nd+ new user (`pending`) or `rejected` -> `'approval_gate'` (`ApprovalGateScreen`). |
| **6. Approved user signs out (`handleSignOut`)** | `true` | `null` | `false` (normally) | reset `false` | `resetTransientUiState()` sets `guestModeEntered(false)`. Returns cleanly to `'welcome'` (`WelcomeEntryScreen`) with Sign In + Guest Mode ready and zero leaked user data. *(If an approved user had unsynced local guest data from a failed sync and signed out without discarding it, `hasGuestData` is `true` so they land on `'workspace'` with their preserved local data.)* |
| **7. Pending / rejected user signs out from `ApprovalGateScreen`** | `true` | `null` | `true` or `false` | reset `false` | If `hasGuestData === true` (pre-registration local data preserved) -> `'workspace'` (Guest Mode Dashboard, setting `guestModeEntered(true)`). If `hasGuestData === false` (registered from Welcome Screen) -> `'welcome'` (`WelcomeEntryScreen`). |
| **8. Approved user session expires (`401`) or revoked (`403` -> `!me.user`)** | `true` | `null` | `false` (normally) | reset `false` | In `refreshWorkspaceState`, reset `guestModeEntered(false)` so an expired session with empty local storage returns to `'welcome'` (Sign In form immediately accessible). |
| **9. Approved user deletes account (`handleDeleteUserAccount`)** | `true` | `null` | `false` (cleared) | reset `false` | Clears `localRepository.clearGuestData()` and resets `guestModeEntered(false)` -> returns cleanly to `'welcome'` (`WelcomeEntryScreen`). |
| **10. Guest clicks `Clear Local Guest Data` (`handleClearGuestData`)** | `true` | `null` | `false` (cleared) | remains `true` | Stays on the empty Guest Mode Dashboard so the confirmation toast and zeroed counters are clearly visible. On next full page reload (if still empty), `WelcomeEntryScreen` is shown. *(Flagged as Open Design Decision #2.)* |
| **11. Guest deletes their last local account (`handleDeleteAccount`)** | `true` | `null` | `false` | remains `true` | Stays smoothly on Guest Mode Dashboard (`guestModeEntered` is `true` both for visitors who clicked Continue and returning guests). No jarring jump back to Welcome Screen. |
| **12. OAuth `?auth_error=...` on initial mount** | `false -> true` | `null` | `false` vs. `true` | `false` vs. `true` | Mount effect parses and strips `?auth_error=` into `oauthAuthError` (never calling `openAuthModal` prematurely). Once `authReady === true`: if `entryGate === 'welcome'`, passes `initialError={oauthAuthError}` directly to `WelcomeEntryScreen` (zero duplicate `AuthModal`!). If `entryGate === 'workspace'` and `isGuestMode`, opens `AuthModal('signin', oauthAuthError)` and clears `oauthAuthError`. If authenticated, clears `oauthAuthError`. |
| **13. Cross-tab `storage` event while on `WelcomeEntryScreen`** | `true` | `null` | `false -> true` | `false -> true` | Existing `storage` listener in `App.tsx` (active whenever `authReady && isGuestMode`) reloads `localRepository` and refreshes workspace + `guestSummary`. If `localRepository.hasGuestData()` becomes `true`, call `setGuestModeEntered(true)` -> Tab A transitions smoothly from `WelcomeEntryScreen` into Guest Mode Dashboard displaying Tab B's data. |
| **14. Corrupted `localStorage` JSON on boot** | `true` | `null` | `false` (reset) | `false` | `localRepository.reloadFromStorage()` safely resets corrupted JSON to empty envelope and flags `hadCorruptedData`. `surfaceCorruptedStorageWarningIfNeeded()` sets `errorBanner`, which renders as a dismissible notice bar directly below the `WelcomeEntryScreen` header. |

---

## 7. Security & Concurrency Rules

- **Auth & Approval Gate Invariants Preserved:** `WelcomeEntryScreen` calls only public auth endpoints (`GET /api/auth/providers`, `POST /api/auth/login`, `POST /api/auth/register`, and `GET /api/auth/google`). All financial endpoints remain gated by `withAuth(..., { approved: true })` and PostgreSQL `family_members` checks.
- **CSRF Protection:** `api.login` and `api.register` in `src/api.ts` automatically attach `X-Requested-With: fetch` on `POST` requests.
- **No Sensitive Data Leakage:** `handleSignOut` and `handleDeleteUserAccount` clear all React state collections and reset `guestModeEntered = false` before showing `WelcomeEntryScreen`. No server-side user data is ever written to `localStorage`.
- **In-Flight Auth Lockout:** While `loading === true` inside `WelcomeEntryScreen`, the `"Continue in Guest Mode →"` button, Google OAuth button, mode toggle, and submit button are all disabled to prevent double-submits or racing into Guest Mode while a login/registration session cookie is being established.

---

## 8. Testing & Acceptance Criteria

### 8.1 Unit Tests (`src/utils/welcomeGate.test.ts`, run via `npm run test:unit`)
1. **`resolveAppEntryGate` matrix:**
   - Returns `'loading'` whenever `authReady === false` (even if `userStatus` is `'approved'` or `hasGuestData` is `true`).
   - Returns `'workspace'` for `authReady: true, userStatus: 'approved'` regardless of `hasGuestData` / `guestModeEntered`.
   - Returns `'approval_gate'` for `authReady: true, userStatus: 'pending'` and `'rejected'` regardless of `hasGuestData` / `guestModeEntered`.
   - Returns `'welcome'` for `authReady: true, userStatus: null, hasGuestData: false, guestModeEntered: false`.
   - Returns `'workspace'` for `authReady: true, userStatus: null, hasGuestData: true, guestModeEntered: false` (returning guest bypass).
   - Returns `'workspace'` for `authReady: true, userStatus: null, hasGuestData: false, guestModeEntered: true` (post-click guest session).
2. **`validateEmailAuthInput` boundary checks:**
   - Rejects empty / malformed / >254-char email in both modes.
   - In `signup` mode: rejects empty or >100-char `displayName`, rejects passwords <8 chars or >128 chars, accepts valid 8-char password.
   - In `signin` mode: rejects empty password, accepts valid non-empty password even without `displayName`.

### 8.2 Existing Test Suites (Regression Gate)
- `npm run lint` (`tsc --noEmit && tsc -p tsconfig.server.json --noEmit`) passes with 0 errors.
- `npm run test:unit` passes all tests in `formatters.test.ts`, `localStorageRepository.test.ts`, and `welcomeGate.test.ts`.
- `npm run test:api` passes all PostgreSQL API integration tests in `server/app.test.ts`.
- `npm run build` succeeds cleanly.

### 8.3 Browser E2E Verification & Acceptance Criteria
1. **Visual & Responsive Fidelity (Desktop `1440x900` + Mobile `390x844`):**
   - Fresh browser context (no cookies, empty `localStorage`) loads directly into `WelcomeEntryScreen` after bootstrap without flashing the dashboard.
   - Top header displays only `Patrimoine EUR` in `Fraunces` on `#FFFFFF` with `#E5E0D8` bottom border.
   - Desktop renders a balanced 2-column equal-height split card layout on `#FAF8F5`; mobile stacks cleanly in 1 column with zero horizontal overflow.
   - Left Card matches mockup copy (`LOCAL SESSION`, `Guest Mode`, subtitle, 3 checkmark bullets, `Continue in Guest Mode →`, confidentiality caption).
   - Right Card matches mockup copy (`Sign In`, subtitle, `Email Address`, `Password` with no broken `"Forgot password?"` link, `Sign In →`, `"Don't have an account? Create Account"`).
2. **Guest Mode Entry & Returning Guest Persistence:**
   - Clicking `Continue in Guest Mode →` transitions immediately into the empty Guest Mode Dashboard (`GuestModeBanner` visible).
   - Reloading while still empty returns to `WelcomeEntryScreen`.
   - Entering Guest Mode, creating an EUR account, and reloading skips `WelcomeEntryScreen` and opens the Guest Mode Dashboard directly with the saved account.
   - Deleting that sole local account during the session keeps the user smoothly on the Guest Mode Dashboard (no jarring jump to Welcome Screen); reloading afterward shows `WelcomeEntryScreen`.
3. **Inline Sign Up, Sign In, Approval Gate & Sign Out:**
   - Toggling `Create Account` reveals `Full Name`, switches heading/copy/button cleanly, and toggles back via `Already have an account? Sign In`.
   - Submitting invalid input shows inline `role="alert"` error without wiping form fields.
   - Registering the 1st user directly from `WelcomeEntryScreen` bootstraps Admin (`approved`) and enters the authenticated dashboard.
   - Clicking `Sign Out` as an approved user returns cleanly to `WelcomeEntryScreen`.
   - Registering a 2nd user from `WelcomeEntryScreen` lands on `ApprovalGateScreen`; signing out from `ApprovalGateScreen` with no local guest data returns to `WelcomeEntryScreen` (and with local guest data returns to Guest Mode Dashboard).
4. **Edge Cases:**
   - Navigating to `/?auth_error=invalid_oauth_state` with empty `localStorage` strips the query parameter and displays the decoded error inline inside the Right Card of `WelcomeEntryScreen` (no `AuthModal` popup).
   - Navigating to `/?invite=ABCD1234` with empty `localStorage` displays the Family invitation callout inside the Right Card of `WelcomeEntryScreen`.
   - Corrupted JSON in `localStorage['patrimoine_eur_guest_v1']` recovers gracefully to `WelcomeEntryScreen` with a visible dismissible warning banner (no crash).
   - Creating a guest account in Tab B while Tab A sits on `WelcomeEntryScreen` transitions Tab A smoothly into the Guest Mode Dashboard via the `storage` event.
