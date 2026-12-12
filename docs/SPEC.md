# Feature Specification: Rebrand to FinTrack, Remove "EUR" Branding & Customizable Currency Symbol

## 1. Goal & Scope

### Goal
1. **Rebrand the application** from **Patrimoine EUR** to **FinTrack** across all user-facing UI, HTML metadata, server logs, package metadata, and project documentation.
2. **Remove hardcoded "EUR" / "(EUR)" / "€" labels everywhere** in the UI, charts, modals, validation errors, empty states, and copy (e.g., `Cash Savings (EUR)` → `Cash Savings`, `Bank Accounts (EUR)` → `Bank Accounts`, `Savings Vaults (EUR)` → `Savings Vaults`, `Personal Net Balance (EUR)` → `Personal Net Balance`, `Transfer EUR` → `Transfer`, `+ Log EUR Entry` → `+ Log Entry`).
3. **Introduce a customizable display currency symbol setting**:
   - Defaults to **`€`**, always positioned **before** the numeric value (e.g., `€1,234.50`, `-€50.00`, `+€25.00`).
   - Allows users (both authenticated and Guest Mode) to switch to another currency symbol (such as `$`, `£`, `CHF`, `¥`, `zł`, `CA$`, etc., or any valid custom symbol of 1–5 characters) via an intuitive UI setting.
   - Persists per-user in PostgreSQL (`users.currency_symbol`) for authenticated users and in `localStorage` (`fintrack_currency_symbol_v1`) for Guest Mode users.

### Explicit Non-Goals
- **No FX conversion or multi-currency accounting**: Changing the currency symbol changes **display formatting only**. Stored integer-cent values (`balance_cents`, `amount_cents`) in PostgreSQL and `localStorage` are never converted or recalculated.
- **No per-account heterogeneous currencies**: One active display currency symbol applies uniformly across the user's Personal, Family, and Combined views.
- **No breaking infrastructure/deployment renames** *(subject to Open Decision #1)*:
  - Do **not** edit already-applied SQL migrations (`001_init.sql`, `002_user_account_deletion.sql`, `003_guest_sync_idempotency.sql`).
  - Keep `deploy/patrimoine-eur.service` filename and `/var/www/patrimoine-eur` deployment path unchanged (updating only `Description=` inside the unit file) so existing Linux production servers, GitHub Actions secrets (`DEPLOY_PATH`, `DEPLOY_POST_CMD`), and `sudoers` rules continue working with zero downtime.
  - Keep internal cookie names (`patrimoine_session`, `patrimoine_oauth_state`) unchanged so existing authenticated users are not forcibly logged out on deploy.
  - Keep `GUEST_STORAGE_KEY = 'patrimoine_eur_guest_v1'` unchanged so existing Guest Mode users do not lose their browser-local accounts and entries.
- **No new npm dependencies** in `package.json`.

---

## 2. Target File Plan & Strictly Non-Overlapping Engineer Slices

Work is organized into **Wave 1** (shared foundation, executed first) followed by **Wave 2** (3 strictly disjoint slices that can run in parallel with zero file overlap).

### Wave 1 — Foundation (Shared Types, Formatters & SQL Migration)
| File | Action | Responsibility |
| --- | --- | --- |
| `src/types/finance.ts` | Modify | Add `DEFAULT_CURRENCY_SYMBOL`, `CURRENCY_PRESETS`, `CurrencyPreset`, `CURRENCY_SYMBOL_MIN_LENGTH`, `CURRENCY_SYMBOL_MAX_LENGTH`, `CURRENCY_SYMBOL_PATTERN`; rename `MAX_EUR_AMOUNT` → `MAX_AMOUNT`; add `currencySymbol: string` to `UserProfile`. |
| `src/utils/formatters.ts` | Modify | Replace `formatEUR` / `formatCompactEUR` / `roundEUR` with `formatCurrency`, `formatCompactCurrency`, `roundAmount`, `isValidCurrencySymbol`, and `normalizeCurrencySymbol`; remove `EUR` comments. |
| `src/utils/formatters.test.ts` | Modify | Update tests for `roundAmount`, `formatCurrency`, `formatCompactCurrency`, `isValidCurrencySymbol`, `normalizeCurrencySymbol` across `€`, `$`, `£`, `CHF`, `zł`, negative/positive/zero/compact/invalid-fallback cases. |
| `server/migrations/004_user_currency_preference.sql` | Create | Idempotent PostgreSQL migration adding `users.currency_symbol TEXT NOT NULL DEFAULT '€'` with `CHECK` constraint synchronized with `VALIDATION_LIMITS`. |

### Wave 2 — Slice A: Backend & PostgreSQL Integration Tests
| File | Action | Responsibility |
| --- | --- | --- |
| `server/auth.ts` | Modify | Add `currency_symbol: string` to `UserRow`; map `currencySymbol: row.currency_symbol || DEFAULT_CURRENCY_SYMBOL` in `mapUserRow`. |
| `server/app.ts` | Modify | Add `validateCurrencySymbol`, `PATCH /api/user/preferences`, optional `currencySymbol` on `POST /api/auth/register`; rename internal `centsToEur`/`eurToCents` → `centsToAmount`/`amountToCents`; update `VALIDATION_LIMITS.MAX_AMOUNT` references; remove all `"EUR"` and `"€0.00"` strings from API error messages. |
| `server/index.ts` | Modify | Update startup & failure log strings from `Patrimoine EUR` to `FinTrack`. |
| `server/app.test.ts` | Modify | Verify `004_user_currency_preference.sql` direct re-execution idempotency; add end-to-end tests for default `currencySymbol: '€'`, `PATCH /api/user/preferences` (auth, CSRF, valid presets & custom symbols, invalid symbol rejections, persistence across `/api/auth/me` & `/api/state`), and optional `currencySymbol` on registration. |

### Wave 2 — Slice B: API Client, Repositories & UI Components
| File | Action | Responsibility |
| --- | --- | --- |
| `src/api.ts` | Modify | Add `updatePreferences: (data: { currencySymbol: string }) => request<{ user: UserProfile }>('/api/user/preferences', ...)` and optional `currencySymbol?: string` on `api.register`. |
| `src/repositories/financeRepository.ts` | Modify | Export `GUEST_CURRENCY_STORAGE_KEY = 'fintrack_currency_symbol_v1'` (preserve `GUEST_STORAGE_KEY = 'patrimoine_eur_guest_v1'`). |
| `src/repositories/localStorageRepository.ts` | Modify | Add `getCurrencySymbol()` and `setCurrencySymbol(symbol)` with degraded-storage fallback; replace `roundEUR` → `roundAmount`, `MAX_EUR_AMOUNT` → `MAX_AMOUNT`, remove `"EUR"` / `"€0.00"` from error messages. |
| `src/repositories/localStorageRepository.test.ts` | Modify | Update error regex assertion (`/greater than 0/i`) and `MAX_AMOUNT` reference; add tests for `getCurrencySymbol` / `setCurrencySymbol` (default `€`, valid persistence, invalid rejection, degraded storage, preserved across `clearGuestData`, cross-tab reload). |
| `src/components/CurrencySettings.tsx` | Create | Reusable `CurrencySettingsCard` (for User Panel & Guest User Panel) and `CurrencyModal` (quick-switcher modal opened from the workspace toolbar), featuring curated presets, custom symbol input (1–5 chars), live formatted preview, inline validation, and `role="dialog"` / `Escape` / backdrop dismissal. |
| `src/components/AccountAndEntryModals.tsx` | Modify | Accept `currencySymbol: string` on `AccountModal`, `EntryModal`, `TransferModal`; replace all `formatEUR` → `formatCurrency(..., currencySymbol)` and `roundEUR` → `roundAmount`; replace hardcoded `€` prefix spans with flex prefix containers rendering `{currencySymbol}`; strip all `EUR` / `(EUR)` / `(EUR €)` labels and error copy. |
| `src/components/AnalyticsCharts.tsx` | Modify | Accept `currencySymbol: string`; replace `formatEUR`/`formatCompactEUR` with `formatCurrency`/`formatCompactCurrency`; widen Y-axis for multi-char symbols (`currencySymbol.length > 1 ? 84 : 68`); rename gradient ID `eurBalanceFill` → `balanceFill`; remove `(EUR)` / `(+ EUR)` / `(- EUR)` copy. |
| `src/components/AuthAndApprovalGate.tsx` | Modify | Replace `Patrimoine EUR` → `FinTrack` and remove `EUR` / `Euro` copy in `AuthModal`, `AuthScreen`, and `ApprovalGateScreen`; pass optional `currencySymbol?: string` to `AuthModal` (forwarded to `api.register`) and `ApprovalGateScreen` (formats `guestSummary.totalBalance`). |
| `src/components/FamilyAndAdminViews.tsx` | Modify | Accept `currencySymbol: string` on `FamilyWorkspaceSection`; replace `formatEUR` → `formatCurrency(..., currencySymbol)`; remove `EUR` copy (`shared EUR accounts` → `shared family accounts`, placeholder `EUR7K9M2` → `FAM7K9M2`). |
| `src/components/GuestModeViews.tsx` | Modify | Accept `currencySymbol: string` and `onUpdateCurrencySymbol: (symbol: string) => Promise<void>` on `GuestUserPanelSection`; embed `<CurrencySettingsCard />`; replace `formatEUR` → `formatCurrency(..., currencySymbol)`; remove all `EUR` / `(EUR €)` copy. |
| `src/components/UserPanelSection.tsx` | Modify | Accept `onUpdateCurrencySymbol: (symbol: string) => Promise<void>`; embed `<CurrencySettingsCard />`; show active currency in overview card; remove `EUR` copy from account deletion text and `name@domain.eu` placeholder. |
| `src/components/WelcomeEntryScreen.tsx` | Modify | Replace `Patrimoine EUR` header wordmark with `FinTrack`; accept optional `currencySymbol?: string` and pass it to `api.register` on signup. |

### Wave 2 — Slice C: Main App Orchestration, HTML, Metadata & Docs
| File | Action | Responsibility |
| --- | --- | --- |
| `src/App.tsx` | Modify | Replace all `Patrimoine EUR` → `FinTrack` and delete all `EUR` / `(EUR)` / `(EUR €)` labels; manage `activeCurrencySymbol` state (`userProfile?.currencySymbol ?? guestCurrencySymbol`); add `handleUpdateCurrencySymbol`; sync `GUEST_CURRENCY_STORAGE_KEY` on cross-tab `storage` events; add compact Currency button in workspace toolbar + `<CurrencyModal />`; pass `currencySymbol` and `onUpdateCurrencySymbol` to all child components; migrate `sessionStorage` invite key to `'fintrack_invite_code'` with legacy fallback read of `'patrimoine_invite_code'`. |
| `index.html` | Modify | Update `<title>`, `meta[name="description"]`, `og:title`, `og:description` to **FinTrack** and remove European/EUR branding. |
| `package.json` | Modify | Update `"name"` to `"fintrack"`. |
| `README.md` | Modify | Rebrand to **FinTrack**, remove EUR-only framing, document Display Currency setting and `PATCH /api/user/preferences`. |
| `AGENTS.md` | Modify | Update project title/references to **FinTrack**, update formatter/constant names (`formatCurrency`, `roundAmount`, `MAX_AMOUNT`), note migration `004_user_currency_preference.sql`. |
| `security_spec.md` | Modify | Replace `"All EUR balances and amounts"` with `"All monetary balances and amounts"`, document `/api/user/preferences` CSRF + auth + `CHECK` constraint parity. |
| `deploy/patrimoine-eur.service` | Modify | Update `Description=FinTrack Personal & Family Finance Tracker` only (keep unit filename and `/var/www/patrimoine-eur` paths intact). |

---

## 3. Data Model & Migrations

### New Migration: `server/migrations/004_user_currency_preference.sql`
*(Existing migrations: `001_init.sql`, `002_user_account_deletion.sql`, `003_guest_sync_idempotency.sql`. Never modify prior migrations.)*

```sql
-- Per-user display currency symbol preference (display-only, default '€')

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS currency_symbol TEXT NOT NULL DEFAULT '€';

UPDATE users
   SET currency_symbol = '€'
 WHERE currency_symbol IS NULL
    OR char_length(currency_symbol) NOT BETWEEN 1 AND 5
    OR btrim(currency_symbol) <> currency_symbol;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_users_currency_symbol'
       AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_currency_symbol
      CHECK (
        char_length(currency_symbol) BETWEEN 1 AND 5
        AND btrim(currency_symbol) = currency_symbol
        AND currency_symbol !~ '[[:space:][:cntrl:]0-9+<>"''`-]'
        AND strpos(currency_symbol, '\') = 0
      );
  END IF;
END $$;
```

**Properties:**
- **100% Idempotent**: Safe to run repeatedly on fresh or existing databases (`ADD COLUMN IF NOT EXISTS` + `pg_constraint` guard).
- **Backward Compatible**: All existing `users` rows immediately receive `'€'`.
- **Cent-Precision Preserved**: `accounts.balance_cents` (`BIGINT`) and `entries.amount_cents` (`BIGINT`) remain completely unchanged.

---

## 4. Interfaces, Validation & API Contracts

### 4.1 Shared Types & Constants (`src/types/finance.ts`)

```ts
export const DEFAULT_CURRENCY_SYMBOL = '€' as const;

export interface CurrencyPreset {
  symbol: string;
  code: string;
  label: string;
}

export const CURRENCY_PRESETS: readonly CurrencyPreset[] = [
  { symbol: '€', code: 'EUR', label: 'Euro' },
  { symbol: '$', code: 'USD', label: 'US Dollar' },
  { symbol: '£', code: 'GBP', label: 'British Pound' },
  { symbol: 'CHF', code: 'CHF', label: 'Swiss Franc' },
  { symbol: '¥', code: 'JPY', label: 'Yen / Yuan' },
  { symbol: 'CA$', code: 'CAD', label: 'Canadian Dollar' },
  { symbol: 'A$', code: 'AUD', label: 'Australian Dollar' },
  { symbol: 'zł', code: 'PLN', label: 'Polish Złoty' },
  { symbol: 'kr', code: 'SEK', label: 'Krona / Krone' },
  { symbol: '₹', code: 'INR', label: 'Indian Rupee' },
  { symbol: '₴', code: 'UAH', label: 'Ukrainian Hryvnia' },
  { symbol: '₺', code: 'TRY', label: 'Turkish Lira' },
  { symbol: 'R$', code: 'BRL', label: 'Brazilian Real' },
  { symbol: '₩', code: 'KRW', label: 'South Korean Won' },
] as const;

export const VALIDATION_LIMITS = {
  // ...existing limits unchanged...
  CURRENCY_SYMBOL_MIN_LENGTH: 1,
  CURRENCY_SYMBOL_MAX_LENGTH: 5,
  CURRENCY_SYMBOL_PATTERN: /^[^\s\u0000-\u001F\u007F-\u009F0-9+<>"'`\\-]{1,5}$/,
  MAX_AMOUNT: 1_000_000_000, // renamed from MAX_EUR_AMOUNT
  // ...existing sync limits unchanged...
} as const;
```

Update `UserProfile`:
```ts
export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: ApprovalStatus;
  familyId: string;
  currencySymbol: string;
  hasPassword: boolean;
  hasGoogle: boolean;
  createdAt: string;
  updatedAt: string;
}
```

### 4.2 Formatting & Currency Utilities (`src/utils/formatters.ts`)

```ts
const decimalFormatter = new Intl.NumberFormat('en-IE', {
  style: 'decimal',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactDecimalFormatter = new Intl.NumberFormat('en-IE', {
  style: 'decimal',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function isValidCurrencySymbol(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed !== value) return false;
  const codePointLen = Array.from(trimmed).length;
  return (
    codePointLen >= VALIDATION_LIMITS.CURRENCY_SYMBOL_MIN_LENGTH &&
    codePointLen <= VALIDATION_LIMITS.CURRENCY_SYMBOL_MAX_LENGTH &&
    VALIDATION_LIMITS.CURRENCY_SYMBOL_PATTERN.test(trimmed)
  );
}

export function normalizeCurrencySymbol(symbol?: string | null): string {
  if (typeof symbol !== 'string') return DEFAULT_CURRENCY_SYMBOL;
  const trimmed = symbol.trim();
  return isValidCurrencySymbol(trimmed) ? trimmed : DEFAULT_CURRENCY_SYMBOL;
}

function getCurrencyPrefix(symbol?: string | null): string {
  const safeSymbol = normalizeCurrencySymbol(symbol);
  // Add a narrow space after letter-ending symbols (e.g. "CHF 1,234.50", "zł 50.00")
  // Keep tight prefix for glyph symbols (e.g. "€1,234.50", "$1,234.50", "CA$50.00")
  return /\p{L}$/u.test(safeSymbol) ? `${safeSymbol} ` : safeSymbol;
}

export function roundAmount(value: number): number {
  const rounded = Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatCurrency(
  amount: number,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
  showPlusSign = false
): string {
  const safe = roundAmount(amount);
  const prefix = getCurrencyPrefix(currencySymbol);
  const formattedAbs = `${prefix}${decimalFormatter.format(Math.abs(safe))}`;
  if (safe < 0) {
    return `-${formattedAbs}`;
  }
  if (showPlusSign && safe > 0) {
    return `+${formattedAbs}`;
  }
  return formattedAbs;
}

export function formatCompactCurrency(
  amount: number,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL
): string {
  const safe = Number.isFinite(amount) ? (Object.is(amount, -0) ? 0 : amount) : 0;
  const prefix = getCurrencyPrefix(currencySymbol);
  const formattedAbs = `${prefix}${compactDecimalFormatter.format(Math.abs(safe))}`;
  return safe < 0 ? `-${formattedAbs}` : formattedAbs;
}
```

**Formatted Output Examples:**
| Call | Output |
| --- | --- |
| `formatCurrency(1234.5)` | `€1,234.50` |
| `formatCurrency(50, '€', true)` | `+€50.00` |
| `formatCurrency(-50, '€', true)` | `-€50.00` |
| `formatCurrency(0, '€', true)` | `€0.00` |
| `formatCurrency(1234.5, '$')` | `$1,234.50` |
| `formatCurrency(-50, '$', true)` | `-$50.00` |
| `formatCurrency(1234.5, 'CHF')` | `CHF 1,234.50` |
| `formatCurrency(-50, 'CHF', true)` | `-CHF 50.00` |
| `formatCurrency(100, 'zł')` | `zł 100.00` |
| `formatCompactCurrency(-12500, '$')` | `-$12.5K` |
| `formatCompactCurrency(12500, 'CHF')` | `CHF 12.5K` |

### 4.3 REST API Endpoints (`server/app.ts`)

#### `PATCH /api/user/preferences`
- **Auth & CSRF**: `withAuth(...)` (any authenticated user; returns `401` if unauthenticated). Requires `X-Requested-With: fetch` (returns `403` if missing).
- **Request JSON**:
  ```json
  { "currencySymbol": "$" }
  ```
- **Validation**:
  - Trims `req.body?.currencySymbol`.
  - Validates `codePointLen` between `1` and `5` and matches `VALIDATION_LIMITS.CURRENCY_SYMBOL_PATTERN`.
  - On invalid input: `400 { "error": "Currency symbol must be 1–5 valid non-numeric characters (e.g. €, $, £, CHF)." }`.
- **Database Update**:
  ```sql
  UPDATE users
     SET currency_symbol = $1,
         updated_at = NOW()
   WHERE uid = $2
   RETURNING *
  ```
- **Response `200 OK`**:
  ```json
  { "user": { /* full UserProfile including updated currencySymbol */ } }
  ```

#### `POST /api/auth/register` (Backward-Compatible Enhancement)
- **Optional field**: `currencySymbol?: string`.
- If omitted or `undefined`, defaults to `'€'` (DB default).
- If provided, trimmed and validated with the exact same `validateCurrencySymbol` helper (`400` if invalid) and inserted into `users.currency_symbol`.
- Allows a Guest Mode user who already selected `$` (or another symbol) to carry that preference directly into their newly created account.

#### Existing Endpoints Returning `UserProfile`
Because `mapUserRow` maps `currencySymbol: row.currency_symbol || DEFAULT_CURRENCY_SYMBOL`, all existing user-returning routes (`GET /api/auth/me`, `POST /api/auth/login`, `GET /api/state`, `PATCH /api/user/profile`, `PATCH /api/user/email`, `PATCH /api/user/password`, `PATCH /api/admin/users/:uid`) automatically include `currencySymbol`.

### 4.4 Frontend API Client (`src/api.ts`)
```ts
register: (data: {
  email: string;
  password: string;
  displayName: string;
  currencySymbol?: string;
}) =>
  request<{ user: UserProfile }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(data),
  }),

updatePreferences: (data: { currencySymbol: string }) =>
  request<{ user: UserProfile }>('/api/user/preferences', {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
```

### 4.5 Guest Mode Currency Storage (`src/repositories/localStorageRepository.ts`)
- Storage key: `GUEST_CURRENCY_STORAGE_KEY = 'fintrack_currency_symbol_v1'` (defined in `src/repositories/financeRepository.ts`).
- Methods on `LocalStorageRepository`:
  - `getCurrencySymbol(): string` — returns current validated in-memory/localStorage symbol (default `'€'`).
  - `setCurrencySymbol(symbol: string): string` — trims & validates via `isValidCurrencySymbol` (throws descriptive `Error` on invalid input), persists to `localStorage` if available (falls back cleanly to in-memory if storage is degraded), and returns the saved symbol.
  - `reloadFromStorage()` — also reloads `GUEST_CURRENCY_STORAGE_KEY` so cross-tab `storage` events synchronize Guest Mode currency immediately across tabs.
  - `clearGuestData()` — clears `GUEST_STORAGE_KEY` (accounts/entries) while **preserving** the user's display currency preference in `GUEST_CURRENCY_STORAGE_KEY`.

---

## 5. UI/UX Design & Copy Audit

### 5.1 Currency Settings UI (`src/components/CurrencySettings.tsx`)
Preserve the exact warm editorial aesthetic (`#FAF8F5` canvas, `#FFFFFF` cards, `#E5E0D8` borders, `#0F5338` forest green active/primary accent, `#18181B` ink, `#57534E` secondary ink, `Fraunces` headings, `JetBrains Mono` / `tabular-nums` previews).

1. **`CurrencySettingsCard`** (embedded in both `UserPanelSection` and `GuestUserPanelSection`):
   - Heading: `Display Currency` with `Coins` icon + right-aligned current symbol badge.
   - Subtitle: `Choose the currency symbol shown before amounts across FinTrack. Display only — existing balances are not converted.`
   - **Curated Preset Grid** (`grid-cols-2 sm:grid-cols-4 md:grid-cols-7 gap-2`): each button renders the symbol in bold `font-mono` and 3-letter code underneath (`€ EUR`, `$ USD`, `£ GBP`, `CHF`, `¥ JPY`, etc.). Selected state uses `bg-[#0F5338] text-white border-[#0F5338]`.
   - **Custom Symbol Input Row**:
     - Text input (`id="currency-symbol-input"`, `maxLength={5}`, `placeholder="e.g. ₪, ฿, CZK"`) synced with preset clicks and editable directly for any custom currency symbol.
     - **Live Format Preview Box** (`bg-[#FAF8F5] border border-[#E5E0D8]`): displays `formatCurrency(1234.56, previewSymbol)`, `formatCurrency(50, previewSymbol, true)`, and `formatCurrency(-25, previewSymbol, true)` in `font-mono tabular-nums`.
   - **Action Row**: `Save Currency` button (disabled while submitting or when trimmed value equals saved `currencySymbol` or is invalid) + inline `role="alert"` error box.
   - **Background Refresh Preservation**: Tracks `lastSyncedSymbolRef` (same pattern as `displayName` in `UserPanelSection`) so background `/api/state` refreshes never wipe an unsaved custom draft.

2. **`CurrencyModal`** (opened from compact Currency button in the workspace toolbar in `src/App.tsx`):
   - Trigger button in workspace toolbar (next to `New Account` and `Transfer`): displays `Coins` icon + `Currency: {activeCurrencySymbol}` in `bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA]`.
   - Modal obeys all `AGENTS.md` modal invariants: `role="dialog"`, `aria-modal="true"`, `aria-labelledby="currency-modal-title"`, `Escape` & backdrop dismissal when idle, inline error display, no input wipe on background refresh.
   - Reuses the same preset grid + custom symbol input + live preview + Save button.

### 5.2 Modal Amount Input Prefix Fix (`src/components/AccountAndEntryModals.tsx`)
Replace fixed `absolute left-3` + `pl-8` (which collides with multi-character symbols like `CHF` or `CA$`) in `AccountModal`, `EntryModal`, and `TransferModal` with a flex prefix wrapper:
```tsx
<div className="flex items-center bg-[#FAF8F5] border border-[#E5E0D8] focus-within:border-[#0F5338]">
  <span className="font-mono text-sm text-[#57534E] pl-3 pr-1.5 select-none shrink-0">
    {currencySymbol}
  </span>
  <input
    type="number"
    step="0.01"
    className="w-full py-2 pr-3 bg-transparent text-sm font-mono tabular-nums text-[#18181B] focus:outline-none"
    ...
  />
</div>
```

### 5.3 Exhaustive Branding & "EUR" Removal Checklist
| File | Old Copy | New Copy |
| --- | --- | --- |
| `index.html` | `Patrimoine EUR — Personal & Family Finance Tracker` | `FinTrack — Personal & Family Finance Tracker` |
| `index.html` | `Self-hosted European personal and family wealth ledger with EUR accounts...` | `Self-hosted personal and family wealth ledger with customizable currency display...` |
| `src/App.tsx` | `Patrimoine EUR` (loading, header, footer) | `FinTrack` |
| `src/App.tsx` | `Patrimoine EUR · Personal & Family Wealth Ledger (EUR €)` | `FinTrack · Personal & Family Wealth Ledger` |
| `src/App.tsx` | `+ Log EUR Entry` / `Transfer EUR` | `+ Log Entry` / `Transfer` |
| `src/App.tsx` | `Personal Net Balance (EUR)` / `Family Shared Balance (EUR)` / `Combined Total Balance (EUR)` | `Personal Net Balance` / `Family Shared Balance` / `Combined Total Balance` |
| `src/App.tsx` | `Bank Accounts (EUR)` / `Cash Savings (EUR)` / `Savings Vaults (EUR)` | `Bank Accounts` / `Cash Savings` / `Savings Vaults` |
| `src/App.tsx` | `Account Breakdown · EUR (€)` | `Account Breakdown` |
| `src/App.tsx` | `No EUR accounts exist in this view yet.` / `Create First EUR Account` | `No accounts exist in this view yet.` / `Create First Account` |
| `src/App.tsx` | `Chronological EUR Movements` / `Log First EUR Entry` / `EUR Deposit` / `EUR Withdrawal` | `Chronological Movements` / `Log First Entry` / `Deposit` / `Withdrawal` |
| `src/App.tsx` | `Personal & Shared Family Accounts · EUR (€)` / `Managed EUR Accounts` / `Current Balance (EUR)` | `Personal & Shared Family Accounts` / `Managed Accounts` / `Current Balance` |
| `src/App.tsx` | `EUR Ledger Entries` / `Amount (EUR)` | `Ledger Entries` / `Amount` |
| `src/App.tsx` | `Created EUR account "..."` | `Created account "..."` |
| `src/components/AccountAndEntryModals.tsx` | `Create EUR Account` / `Edit EUR Account` / `Opening Balance (EUR €)` | `Create Account` / `Edit Account` / `Opening Balance` |
| `src/components/AccountAndEntryModals.tsx` | `Log Ledger Entry (EUR)` / `Edit Ledger Entry (EUR)` / `Set New Account Balance (EUR)` | `Log Ledger Entry` / `Edit Ledger Entry` / `Set New Account Balance` |
| `src/components/AccountAndEntryModals.tsx` | `Amount (EUR €)` / `New Total Balance (EUR €)` / `Transfer Amount (EUR €)` | `Amount` / `New Total Balance` / `Transfer Amount` |
| `src/components/AccountAndEntryModals.tsx` | `Transfer EUR Between Accounts` / `Execute EUR Transfer` | `Transfer Between Accounts` / `Execute Transfer` |
| `src/components/AccountAndEntryModals.tsx` | `€0.00 · No change` & hardcoded `€` prefix spans | `{formatCurrency(0, currencySymbol)} · No change` & `{currencySymbol}` |
| `src/components/AccountAndEntryModals.tsx` | Validation errors mentioning `EUR` / `€0.00` | Currency-agnostic messages / dynamic `${formatCurrency(0, currencySymbol)}` |
| `src/components/AnalyticsCharts.tsx` | `Historical Valuation (EUR)` / `Net Gain (+ EUR)` / `Net Loss (- EUR)` | `Historical Valuation` / `Net Gain (+)` / `Net Loss (-)` |
| `src/components/AuthAndApprovalGate.tsx` | `Patrimoine EUR` / `EUR (€)` / `European Wealth` / `Euro ledger` / `EUR dashboard` | `FinTrack` / currency-agnostic copy / `FinTrack dashboard` |
| `src/components/WelcomeEntryScreen.tsx` | `Patrimoine EUR` | `FinTrack` |
| `src/components/FamilyAndAdminViews.tsx` | `shared EUR accounts` / `e.g. EUR7K9M2` | `shared family accounts` / `e.g. FAM7K9M2` |
| `src/components/GuestModeViews.tsx` | `collaborative EUR accounts` / `personal EUR accounts` / `(EUR €)` / `personal EUR ledger` | `collaborative family accounts` / `personal accounts` / clean headings / `personal ledger` |
| `src/components/UserPanelSection.tsx` | `Personal EUR accounts` | `Personal accounts` |
| `server/app.ts` & `src/repositories/localStorageRepository.ts` | `EUR amount...` / `greater than €0.00` / `permitted EUR bounds` | `Amount...` / `greater than 0` / `permitted bounds` |
| `server/index.ts` | `Patrimoine EUR server` | `FinTrack server` |

---

## 6. Security & Concurrency Rules

- **Auth & CSRF**: `PATCH /api/user/preferences` requires a valid `HttpOnly` session cookie (`withAuth`) and `X-Requested-With: fetch` CSRF header.
- **Validation Parity**: `CURRENCY_SYMBOL_PATTERN` + code-point length (`1..5`) are enforced identically on frontend (`isValidCurrencySymbol`), backend (`validateCurrencySymbol`), and PostgreSQL (`chk_users_currency_symbol`).
- **XSS / Injection Defense**: React auto-escapes JSX text; additionally, `<`, `>`, `"`, `'`, `` ` ``, `\`, control characters, whitespace, digits, `+`, and `-` are rejected at both API and DB layers.
- **User Isolation**: `PATCH /api/user/preferences` strictly updates `WHERE uid = req.authUser.uid` — a user can never modify another user's currency preference.
- **No Unintended Session Churn**: Changing display currency does NOT rotate sessions (unlike email/password changes).
- **Locking**: Single-row `UPDATE users SET currency_symbol = $1, updated_at = NOW() WHERE uid = $2 RETURNING *` is atomic in PostgreSQL without multi-row lock ordering concerns.

---

## 7. Edge Cases & Error Handling

1. **Corrupted/Tampered `localStorage['fintrack_currency_symbol_v1']`**: `getCurrencySymbol()` validates via `isValidCurrencySymbol()` and silently falls back to `'€'`.
2. **Degraded `localStorage` (`SecurityError` / Private Browsing)**: `LocalStorageRepository.setCurrencySymbol()` updates in-memory state so Guest Mode users can still switch currencies for the active tab without crashing.
3. **Cross-Tab Updates (Guest Mode)**: `window.addEventListener('storage', ...)` listens to both `GUEST_STORAGE_KEY` and `GUEST_CURRENCY_STORAGE_KEY`, updating `guestCurrencySymbol` immediately in open tabs.
4. **Switching Between Guest Mode and Authenticated Account**:
   - Guest picks `$` → registers a new account → `$` is forwarded in `api.register({ ..., currencySymbol })` so the new account opens in `$`.
   - Guest picks `$` → signs into an existing account saved with `£` → UI switches immediately to `£` (`userProfile.currencySymbol`).
   - Authenticated user signs out → UI reverts cleanly to the local browser guest preference (or `'€'` default).
5. **Multi-Character Symbols (`CHF`, `CA$`, `zł`)**:
   - Letter-ending symbols insert a space (`CHF 1,234.50`, `-zł 50.00`); glyph-ending symbols stay tight (`€1,234.50`, `CA$1,234.50`).
   - Modal inputs use flex containers so prefixes never overlap numbers.
   - Recharts Y-axis expands width (`84px`) for multi-char symbols to prevent tick truncation.
6. **Zero & Negative-Zero Values**: `formatCurrency(-0, '$', true)` returns `'$0.00'` (never `'-$0.00'` or `'+$0.00'`).

---

## 8. Testing & Acceptance Criteria

### 8.1 Unit Tests (`npm run test:unit`)
- **`src/utils/formatters.test.ts`**:
  - `roundAmount` handles `10.1 + 20.2 === 30.3`, `NaN -> 0`, `-0 -> 0`.
  - `formatCurrency` formats default `€`, `$`, `£`, `CA$`, `CHF`, `zł` with positive, negative, `showPlusSign`, zero, and `-0` inputs; falls back to `€` on invalid/empty symbols.
  - `formatCompactCurrency` formats positive/negative compact values with symbol before value (`€12.5K`, `-$12.5K`, `CHF 12.5K`).
  - `isValidCurrencySymbol` & `normalizeCurrencySymbol` accept all `CURRENCY_PRESETS` and valid 1–5 char custom symbols; reject empty, whitespace-containing, >5 code points, digits, `+`/`-`, HTML/control chars.
- **`src/repositories/localStorageRepository.test.ts`**:
  - Defaults to `'€'`; persists valid symbol changes; rejects invalid symbols; survives `clearGuestData()`; syncs across instances via `reloadFromStorage()`; works in-memory under `SecurityError`.

### 8.2 PostgreSQL API Integration Tests (`server/app.test.ts`, run via `npm run test:api`)
- Re-executing `server/migrations/004_user_currency_preference.sql` directly is idempotent.
- Newly registered users default to `currencySymbol: '€'` on `POST /api/auth/register`, `GET /api/auth/me`, and `GET /api/state`.
- Registration with optional `currencySymbol: '$'` persists `'$'`; registration with invalid `currencySymbol: '123'` returns `400`.
- `PATCH /api/user/preferences`:
  - Returns `401` when unauthenticated, `403` when missing `X-Requested-With: fetch`.
  - Updates to preset (`'$'`, `'CHF'`) and valid custom symbol (`'₪'`) and persists across `GET /api/auth/me` and `GET /api/state`.
  - Rejects empty string, whitespace, >5 chars, digits, `<script>`, `+`/`-` with `400` without mutating DB state.
  - Updating User A's preference does not affect User B's preference.

### 8.3 Full Build & Verification Gates
- `npm run lint` (`tsc --noEmit && tsc -p tsconfig.server.json --noEmit`) passes with 0 errors.
- `npm test` (`test:unit` + `test:api` against PostgreSQL) passes 100%.
- `npm run build` compiles client (`dist/`) and server (`dist-server/`) cleanly.
- Browser E2E checks (Desktop + Mobile):
  1. Page title, Welcome Screen, Dashboard header/footer, Auth Modal, Approval Gate all display **FinTrack** with zero `Patrimoine EUR` or `EUR` leftovers (e.g., `Cash Savings`, `Bank Accounts`, `Savings Vaults`, `Personal Net Balance`).
  2. Default currency renders as `€` before value everywhere (`€1,234.50`, `-€50.00`).
  3. Changing currency to `$` and to `CHF` via both the Workspace Toolbar quick button and User Panel updates KPI cards, account rows, ledger table, charts, and modal input prefixes immediately and persists across page reload (both Guest Mode and authenticated PostgreSQL session).
  4. Multi-character symbols (`CHF`, `CA$`) display cleanly in modals and Recharts axes with zero overlap or clipping.

---

## 9. Open Questions / Decisions for User Approval

1. **Deployment & Internal Storage Identifiers** *(Default: Keep intact)*:
   - Keep `deploy/patrimoine-eur.service` filename, `/var/www/patrimoine-eur`, `patrimoine_session` cookie, and `patrimoine_eur_guest_v1` `localStorage` key unchanged for zero-downtime deploys and zero guest data loss? Or rename infrastructure/service names to `fintrack` as well (requires updating server systemd/sudoers & GitHub Secrets)?
2. **Currency Preference Scope** *(Default: Per-user display-only)*:
   - Confirm per-user display-only currency preference (each user chooses their own symbol; no FX conversion) vs. family-wide shared currency or per-account currency.
3. **Custom Currency Input** *(Default: Presets + custom 1–5 char symbol)*:
   - Confirm allowing both curated presets and free-text custom symbols (1–5 chars), or restrict strictly to the curated preset list.
