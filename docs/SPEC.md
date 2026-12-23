# Subscription Calendar — Technical Specification (`docs/SPEC.md`)

## 1. Goal, Scope & Non-Goals

### Goal
Add a standalone **Subscription Calendar** to FinTrack for tracking recurring outgoing bills/subscriptions and one-off planned payments across **Personal**, **Family**, and **Guest Mode** workspaces.

### In Scope
- Outgoing-only subscriptions/bills (`kind: 'recurring' | 'one_off'`) with lifecycle states (`active`, `paused`, `cancelled`).
- Bounded recurrence engine (`weekly`, `biweekly`, `monthly`, `quarterly`, `yearly`, `custom` every N `days | weeks | months`) with mandatory `startDate` and explicit `endDate`, deterministic month-end clamping, and occasion-level overrides (`skip` | `modify`).
- Scoped edits for recurring occurrences: `this`, `this_and_future` (atomic series split), and `all` (with historical override warning and optional override reset).
- Multi-currency monthly totals normalized to the user's primary display currency via `GET /api/fx-rates` (6-hour cached Frankfurter/ECB API + curated static fallback + optional per-item manual FX rate override), while keeping each item's original currency visible.
- Visual monthly calendar grid (up to 2 favicons + `+N` overflow badge per day cell, monogram fallback), day-detail drawer/panel, filterable/sortable Upcoming list, quick actions, and advance reminders (in-app due-soon banners + optional Web Notification API).
- Full parity across Authenticated Personal, Authenticated Family (verified `family_members`), and Guest Mode (`localStorage` + atomic idempotent sync via `POST /api/sync/guest-data`).

### Explicit Non-Goals
- No coupling or auto-posting to `accounts` or `entries` (the main wealth ledger remains untouched).
- No income/inflow recurring items (outgoing bills/subscriptions only).
- No server-side fetching of user-supplied URLs or favicons (prevents SSRF; favicons are loaded client-side from validated domain strings only).
- No push/email/SMS background job scheduler (reminders are evaluated client-side on active sessions with optional Web Notification API).

---

## 2. Non-Overlapping File Ownership Slices

Implementation is partitioned into 3 strictly non-overlapping slices. Slice 1 must complete (or its exported types must be in place) before Slice 2 and Slice 3 run typecheck/tests; Slice 2 and Slice 3 can execute in parallel once Slice 1 is merged/applied.

- **Slice 1 (Core Types & Pure Engine)**:
  - `src/types/finance.ts`
  - `src/utils/subscriptions.ts` (new)
  - `src/utils/subscriptions.test.ts` (new)
  - `package.json` (add `src/utils/subscriptions.test.ts` to `test:unit`)
- **Slice 2 (Backend, DB & Security)**:
  - `server/migrations/005_subscriptions.sql` (new)
  - `server/fx.ts` (new)
  - `server/auth.ts`
  - `server/app.ts`
  - `server/app.test.ts`
  - `security_spec.md`
- **Slice 3 (Frontend API, Repositories & UI)**:
  - `src/api.ts`
  - `src/repositories/financeRepository.ts`
  - `src/repositories/apiRepository.ts`
  - `src/repositories/localStorageRepository.ts`
  - `src/repositories/localStorageRepository.test.ts`
  - `src/components/SubscriptionsView.tsx` (new)
  - `src/components/SubscriptionModals.tsx` (new)
  - `src/App.tsx`

---

## 3. Shared Types & Validation Limits (`src/types/finance.ts`)

### Constants
```ts
export const DEFAULT_REMINDER_DAYS = 3 as const;
```

Extend `VALIDATION_LIMITS` with:
```ts
  SUBSCRIPTION_NAME_MAX_LENGTH: 80,
  SUBSCRIPTION_DOMAIN_MAX_LENGTH: 120,
  SUBSCRIPTION_DOMAIN_PATTERN:
    /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i,
  SUBSCRIPTION_CURRENCY_CODE_PATTERN: /^[A-Z]{3}$/,
  SUBSCRIPTION_CUSTOM_INTERVAL_MIN: 1,
  SUBSCRIPTION_CUSTOM_INTERVAL_MAX: 365,
  SUBSCRIPTION_REMINDER_DAYS_MAX: 60,
  SUBSCRIPTION_MAX_SPAN_YEARS: 25,
  SUBSCRIPTION_MAX_CUSTOM_FX_RATE: 1_000_000,
  SYNC_MAX_SUBSCRIPTIONS: 500,
  SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM: 200,
```

### Domain Interfaces
```ts
export type SubscriptionKind = 'recurring' | 'one_off';
export type SubscriptionStatus = 'active' | 'paused' | 'cancelled';
export type RecurrenceFrequency =
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'quarterly'
  | 'yearly'
  | 'custom';
export type CustomRecurrenceUnit = 'days' | 'weeks' | 'months';
export type SubscriptionEditScope = 'this' | 'this_and_future' | 'all';
export type SubscriptionOverrideAction = 'skip' | 'modify';

export interface SubscriptionOverride {
  id: string;
  subscriptionId: string;
  originalDate: string; // YYYY-MM-DD
  action: SubscriptionOverrideAction;
  overrideDate?: string; // YYYY-MM-DD
  overrideAmount?: number; // positive rounded to 2 decimals
  overrideNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionItem {
  id: string;
  name: string;
  scope: WorkspaceScope;
  ownerId: string;
  ownerName?: string;
  familyId: string; // '' when scope === 'personal'
  kind: SubscriptionKind;
  status: SubscriptionStatus;
  amount: number; // positive rounded to 2 decimals
  currencyCode: string; // 3-letter uppercase ISO 4217, e.g. 'EUR', 'USD'
  customFxRate?: number; // 1 unit of currencyCode = customFxRate units of primary currency
  frequency?: RecurrenceFrequency; // required when kind === 'recurring'
  customInterval?: number; // 1..365, required when frequency === 'custom'
  customUnit?: CustomRecurrenceUnit; // required when frequency === 'custom'
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (>= startDate; === startDate for one_off)
  websiteDomain: string; // '' or normalized lowercase hostname (e.g. 'spotify.com')
  reminderDaysBefore?: number; // 0..60; undefined inherits user's defaultReminderDays
  note: string;
  statusChangedAt?: string; // YYYY-MM-DD when paused/cancelled; undefined when active
  overrides: SubscriptionOverride[];
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionOccurrence {
  key: string; // `${subscriptionId}:${originalDate}`
  subscriptionId: string;
  subscription: SubscriptionItem;
  originalDate: string; // YYYY-MM-DD
  effectiveDate: string; // YYYY-MM-DD (overrideDate ?? originalDate)
  amount: number; // overrideAmount ?? subscription.amount
  currencyCode: string;
  normalizedAmount: number; // converted to primary currency, rounded via roundAmount()
  note: string; // overrideNote ?? subscription.note
  isOverridden: boolean;
  isMoved: boolean; // Boolean(overrideDate && overrideDate !== originalDate)
  isSkipped: boolean;
  reminderDue: boolean;
  daysUntilDue: number; // integer calendar days from todayDate to effectiveDate
}

export interface FxRatesSnapshot {
  base: 'EUR';
  rates: Record<string, number>; // 1 EUR = rates[CODE] CODE
  updatedAt: string; // ISO-8601
  source: 'live' | 'fallback';
}
```

### Existing Interface Extensions
1. `UserProfile`: add `defaultReminderDays: number;`
2. Guest Sync types:
```ts
export interface GuestSubscriptionOverrideSyncInput {
  originalDate: string;
  action: SubscriptionOverrideAction;
  overrideDate?: string;
  overrideAmount?: number;
  overrideNote?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface GuestSubscriptionSyncInput {
  clientId: string;
  name: string;
  kind: SubscriptionKind;
  status: SubscriptionStatus;
  amount: number;
  currencyCode: string;
  customFxRate?: number;
  frequency?: RecurrenceFrequency;
  customInterval?: number;
  customUnit?: CustomRecurrenceUnit;
  startDate: string;
  endDate: string;
  websiteDomain: string;
  reminderDaysBefore?: number;
  note: string;
  statusChangedAt?: string;
  overrides: GuestSubscriptionOverrideSyncInput[];
  createdAt?: string;
  updatedAt?: string;
}
```
- Extend `GuestSyncRequest`: add `subscriptions?: GuestSubscriptionSyncInput[];`
- Extend `GuestSyncResponse`: add `subscriptionsImported?: number;`
- Extend `GuestStorageEnvelope`: add `subscriptions?: SubscriptionItem[];` (optional for backward compatibility with existing v1 envelopes)
- Extend `GuestDataSummary`: add `subscriptionCount?: number;`

---

## 4. Pure Recurrence, Override, FX & Favicon Engine (`src/utils/subscriptions.ts`)

Must be a zero-dependency pure module using explicit `.ts` relative imports (`../types/finance.ts`, `./formatters.ts`) so both Vite and `node --experimental-strip-types --test` execute it cleanly.

### Static Fallback FX Rates
Export `STATIC_FALLBACK_FX_RATES: Readonly<Record<string, number>>` (base `EUR = 1`) covering all 14 `CURRENCY_PRESETS` codes:
`EUR: 1, USD: 1.08, GBP: 0.85, CHF: 0.94, JPY: 164, CAD: 1.48, AUD: 1.65, PLN: 4.3, SEK: 11.4, INR: 90.5, UAH: 44.5, TRY: 37.0, BRL: 6.2, KRW: 1490`.

Export `DEFAULT_FX_RATES_SNAPSHOT: FxRatesSnapshot` (`base: 'EUR'`, `rates: { ...STATIC_FALLBACK_FX_RATES }`, `updatedAt: '2026-01-01T00:00:00.000Z'`, `source: 'fallback'`).

### Date & Calendar Math (Zero DST Drift)
All date operations parse `YYYY-MM-DD` into `{ year, month, day }` (1-indexed `month` 1..12) and operate strictly via `Date.UTC(year, month - 1, day)`.

- `parseIsoDate(dateStr: string): { year: number; month: number; day: number } | null`
  Validates `VALIDATION_LIMITS.DATE_PATTERN` and verifies round-trip UTC date (rejects invalid calendar dates like `2026-02-30` or `2026-13-01`).
- `formatIsoDate(year: number, month: number, day: number): string`
  Returns `YYYY-MM-DD` zero-padded.
- `isValidCalendarDate(dateStr: string): boolean`
  Returns `parseIsoDate(dateStr) !== null`.
- `daysInMonth(year: number, month: number): number`
  Returns `new Date(Date.UTC(year, month, 0)).getUTCDate()`.
- `diffCalendarDays(fromDate: string, toDate: string): number`
  Returns integer `(utcMs(toDate) - utcMs(fromDate)) / 86_400_000`.
- `addDaysIso(dateStr: string, days: number): string`
  Adds `days` in UTC and formats `YYYY-MM-DD`.
- `addMonthsClamped(anchorDate: string, monthsToAdd: number): string`
  Computes target `(year, month)` from `anchorDate` + `monthsToAdd`, then clamps `day = Math.min(anchor.day, daysInMonth(targetYear, targetMonth))`.
  Example: `addMonthsClamped('2026-01-31', 1)` → `'2026-02-28'`; `addMonthsClamped('2026-01-31', 2)` → `'2026-03-31'`; `addMonthsClamped('2028-01-31', 1)` → `'2028-02-29'`.
- `getMonthDateBounds(year: number, month: number): { start: string; end: string }`
  Returns `{ start: 'YYYY-MM-01', end: 'YYYY-MM-<lastDay>' }`.

### Recurrence & Occurrence Expansion
- `generateSeriesDates(item: Pick<SubscriptionItem, 'kind' | 'frequency' | 'customInterval' | 'customUnit' | 'startDate' | 'endDate'>): string[]`
  - If `!isValidCalendarDate(startDate)` or `!isValidCalendarDate(endDate)` or `endDate < startDate`, returns `[]`.
  - If `kind === 'one_off'`, returns `[startDate]`.
  - Otherwise iterates step index `k = 0, 1, 2, ...` from `startDate`:
    - `weekly`: `addDaysIso(startDate, k * 7)`
    - `biweekly`: `addDaysIso(startDate, k * 14)`
    - `monthly`: `addMonthsClamped(startDate, k)`
    - `quarterly`: `addMonthsClamped(startDate, k * 3)`
    - `yearly`: `addMonthsClamped(startDate, k * 12)`
    - `custom`:
      - `days`: `addDaysIso(startDate, k * customInterval)`
      - `weeks`: `addDaysIso(startDate, k * customInterval * 7)`
      - `months`: `addMonthsClamped(startDate, k * customInterval)`
  - Stops when `nextDate > endDate` (inclusive of `endDate`) or safety cap `10_000` occurrences reached.

- `expandSubscriptionOccurrences(items: SubscriptionItem[], options: { rangeStart: string; rangeEnd: string; todayDate: string; primaryCurrencyCode: string; fxRates: FxRatesSnapshot; defaultReminderDays: number; includeSkipped?: boolean }): SubscriptionOccurrence[]`
  - For each `item`:
    - Computes raw dates via `generateSeriesDates(item)`.
    - Maps `item.overrides` by `originalDate`.
    - Status cutoff: if `item.status === 'paused' || item.status === 'cancelled'`, `cutoffDate = item.statusChangedAt || options.todayDate`; any occurrence whose `originalDate > cutoffDate` is NOT emitted (historical occurrences on or before `cutoffDate` remain visible).
    - For each `originalDate`:
      - Look up `override = overrideMap.get(originalDate)`.
      - `isSkipped = override?.action === 'skip'`.
      - If `isSkipped && !options.includeSkipped`, continue.
      - `effectiveDate = override?.action === 'modify' && override.overrideDate ? override.overrideDate : originalDate`.
      - Window filter: include occurrence iff `effectiveDate >= options.rangeStart && effectiveDate <= options.rangeEnd` (note: this naturally includes occurrences whose `originalDate` was outside the month but whose `overrideDate` moved into the month, and excludes occurrences moved out of the month).
      - `amount = override?.action === 'modify' && override.overrideAmount !== undefined ? roundAmount(override.overrideAmount) : roundAmount(item.amount)`.
      - `note = override?.action === 'modify' && override.overrideNote !== undefined ? override.overrideNote : item.note`.
      - `normalizedAmount = convertToPrimaryCurrency(amount, item.currencyCode, options.primaryCurrencyCode, options.fxRates, item.customFxRate)`.
      - `daysUntilDue = diffCalendarDays(options.todayDate, effectiveDate)`.
      - `effectiveLeadDays = item.reminderDaysBefore ?? options.defaultReminderDays`.
      - `reminderDue = item.status === 'active' && !isSkipped && daysUntilDue >= 0 && daysUntilDue <= effectiveLeadDays`.
      - Push `SubscriptionOccurrence`.
  - Returns occurrences sorted deterministically by:
    1. `effectiveDate` ascending
    2. `normalizedAmount` descending
    3. `subscription.createdAt` ascending
    4. `subscription.id` ascending

- `computeSplitBoundaries(item: Pick<SubscriptionItem, 'kind' | 'frequency' | 'customInterval' | 'customUnit' | 'startDate' | 'endDate'>, targetOriginalDate: string): { isFirstOccurrence: boolean; previousOccurrenceDate: string | null; isValidTarget: boolean }`
  - Generates dates via `generateSeriesDates(item)`.
  - Finds `idx = dates.indexOf(targetOriginalDate)`.
  - If `idx === -1`: returns `{ isFirstOccurrence: false, previousOccurrenceDate: null, isValidTarget: false }`.
  - If `idx === 0`: returns `{ isFirstOccurrence: true, previousOccurrenceDate: null, isValidTarget: true }`.
  - Otherwise: returns `{ isFirstOccurrence: false, previousOccurrenceDate: dates[idx - 1], isValidTarget: true }`.

### Currency Normalization & Monthly Totals
- `resolvePrimaryCurrencyCode(currencySymbol: string): string`
  - Matches `currencySymbol.trim()` against `CURRENCY_PRESETS` by `symbol` (case-sensitive first, then uppercase match against `code`). Falls back to `'EUR'`.
- `getCurrencySymbolForCode(currencyCode: string): string`
  - Looks up `currencyCode.toUpperCase()` in `CURRENCY_PRESETS` and returns `preset.symbol`, or `currencyCode.toUpperCase()` if not in presets.
- `convertToPrimaryCurrency(amount: number, fromCode: string, primaryCode: string, fxRates: FxRatesSnapshot, customFxRate?: number): number`
  - If `fromCode.toUpperCase() === primaryCode.toUpperCase()`, returns `roundAmount(amount)`.
  - If `customFxRate !== undefined && Number.isFinite(customFxRate) && customFxRate > 0`, returns `roundAmount(amount * customFxRate)`.
  - Otherwise looks up `fromRate = fxRates.rates[from] ?? STATIC_FALLBACK_FX_RATES[from]` and `toRate = fxRates.rates[to] ?? STATIC_FALLBACK_FX_RATES[to]`.
  - If both are finite and `> 0`, returns `roundAmount((amount / fromRate) * toRate)`.
  - Fallback if an unknown code has no rate: returns `roundAmount(amount)`.
- `summarizeMonthOccurrences(occurrences: SubscriptionOccurrence[]): { totalPrimary: number; count: number; byCurrency: Array<{ currencyCode: string; originalTotal: number; primaryTotal: number; count: number }> }`
  - Aggregates only non-skipped occurrences (`!occ.isSkipped`) using exact integer-cent sums (`Math.round(val * 100)`), then converts back via `roundAmount(cents / 100)`.

### Domain, Favicon & Monogram Helpers
- `sanitizeDomain(raw: string): string`
  - Trims, lowercases, strips leading `https://`, `http://`, `www.`, strips any path/query/hash/port (`split(/[/?#:]/)[0]`).
  - Returns cleaned hostname if it matches `VALIDATION_LIMITS.SUBSCRIPTION_DOMAIN_PATTERN` and `<= VALIDATION_LIMITS.SUBSCRIPTION_DOMAIN_MAX_LENGTH`, else `''`.
- `inferDomainFromName(name: string): string`
  - Case-insensitive substring/prefix match against curated map of popular services (at minimum: `spotify`, `netflix`, `figma`, `dropbox`, `notion`, `google one`, `google`, `icloud`, `apple`, `chatgpt`, `openai`, `claude`, `anthropic`, `youtube`, `amazon prime`, `amazon`, `github`, `adobe`, `slack`, `1password`, `disney+`, `disney`, `hbo`, `max`, `hulu`, `canva`, `linear`, `vercel`, `cloudflare`, `hetzner`, `digitalocean`, `aws`, `microsoft`, `office 365`, `linkedin`, `audible`, `kindle`, `playstation`, `xbox`, `nintendo`, `twitch`, `patreon`, `substack`, `medium`, `nytimes`, `economist`, `strava`, `duolingo`, `headspace`, `calm`, `proton`, `fastmail`, `nordvpn`, `expressvpn`, `tailscale`).
  - Returns inferred domain (e.g. `'spotify.com'`) or `''`.
- `getFaviconUrl(domain: string): string | null`
  - Calls `sanitizeDomain(domain)`. If non-empty, returns `` `https://www.google.com/s2/favicons?domain=${encodeURIComponent(clean)}&sz=64` ``; else `null`.
- `getBrandMonogram(name: string): { initials: string; bgHex: string; textHex: string }`
  - Deterministic 1–2 char uppercase initials + warm editorial badge color selected from a fixed accessible palette via hash of `name.toLowerCase()`.

### Advance Reminder Evaluator
- `getDueSoonReminders(items: SubscriptionItem[], options: { todayDate: string; primaryCurrencyCode: string; fxRates: FxRatesSnapshot; defaultReminderDays: number }): SubscriptionOccurrence[]`
  - Expands occurrences across `[todayDate, addDaysIso(todayDate, VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX)]` with `includeSkipped: false`.
  - Filters to `occ.reminderDue === true`.
  - Sorts by `daysUntilDue` ascending, then `normalizedAmount` descending.

---

## 5. PostgreSQL Migration (`server/migrations/005_subscriptions.sql`)

Must be fully idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `DO $$ ... pg_constraint ... END $$`).

```sql
-- Subscription Calendar schema: subscriptions, subscription_overrides,
-- user default reminder lead time, and guest sync subscription tracking.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS default_reminder_days INTEGER NOT NULL DEFAULT 3;

UPDATE users
   SET default_reminder_days = 3
 WHERE default_reminder_days IS NULL
    OR default_reminder_days < 0
    OR default_reminder_days > 60;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_users_default_reminder_days'
       AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT chk_users_default_reminder_days
      CHECK (default_reminder_days BETWEEN 0 AND 60);
  END IF;
END $$;

ALTER TABLE guest_sync_batches
  ADD COLUMN IF NOT EXISTS subscriptions_imported INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'chk_guest_sync_batches_subscriptions_imported'
       AND conrelid = 'guest_sync_batches'::regclass
  ) THEN
    ALTER TABLE guest_sync_batches
      ADD CONSTRAINT chk_guest_sync_batches_subscriptions_imported
      CHECK (subscriptions_imported >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'family')),
  owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  family_id TEXT REFERENCES families(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('recurring', 'one_off')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'cancelled')),
  amount_cents BIGINT NOT NULL CHECK (amount_cents > 0 AND amount_cents <= 100000000000),
  currency_code TEXT NOT NULL DEFAULT 'EUR' CHECK (currency_code ~ '^[A-Z]{3}$'),
  custom_fx_rate DOUBLE PRECISION CHECK (
    custom_fx_rate IS NULL OR (custom_fx_rate > 0 AND custom_fx_rate <= 1000000)
  ),
  frequency TEXT CHECK (
    frequency IS NULL OR frequency IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly', 'custom')
  ),
  custom_interval INTEGER CHECK (
    custom_interval IS NULL OR custom_interval BETWEEN 1 AND 365
  ),
  custom_unit TEXT CHECK (
    custom_unit IS NULL OR custom_unit IN ('days', 'weeks', 'months')
  ),
  start_date TEXT NOT NULL CHECK (start_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  end_date TEXT NOT NULL CHECK (end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' AND end_date >= start_date),
  website_domain TEXT NOT NULL DEFAULT '' CHECK (char_length(website_domain) <= 120),
  reminder_days_before INTEGER CHECK (
    reminder_days_before IS NULL OR reminder_days_before BETWEEN 0 AND 60
  ),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 280),
  status_changed_at TEXT CHECK (
    status_changed_at IS NULL OR status_changed_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (
    (scope = 'personal' AND family_id IS NULL) OR
    (scope = 'family' AND family_id IS NOT NULL)
  ),
  CHECK (
    (kind = 'one_off' AND frequency IS NULL AND custom_interval IS NULL AND custom_unit IS NULL AND end_date = start_date) OR
    (kind = 'recurring' AND frequency IS NOT NULL)
  ),
  CHECK (
    (frequency = 'custom' AND custom_interval IS NOT NULL AND custom_unit IS NOT NULL) OR
    (frequency IS DISTINCT FROM 'custom' AND custom_interval IS NULL AND custom_unit IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_owner_scope ON subscriptions(owner_id, scope);
CREATE INDEX IF NOT EXISTS idx_subscriptions_family_scope ON subscriptions(family_id, scope);

CREATE TABLE IF NOT EXISTS subscription_overrides (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  original_date TEXT NOT NULL CHECK (original_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  action TEXT NOT NULL CHECK (action IN ('skip', 'modify')),
  override_date TEXT CHECK (override_date IS NULL OR override_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  override_amount_cents BIGINT CHECK (
    override_amount_cents IS NULL OR (override_amount_cents > 0 AND override_amount_cents <= 100000000000)
  ),
  override_note TEXT CHECK (override_note IS NULL OR char_length(override_note) <= 280),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (subscription_id, original_date),
  CHECK (
    (action = 'skip' AND override_date IS NULL AND override_amount_cents IS NULL AND override_note IS NULL) OR
    (action = 'modify')
  )
);

CREATE INDEX IF NOT EXISTS idx_subscription_overrides_sub_id ON subscription_overrides(subscription_id);
```

---

## 6. Backend FX Service & REST API (`server/fx.ts`, `server/auth.ts`, `server/app.ts`)

### `server/fx.ts`
- Exports `STATIC_FALLBACK_FX_RATES` (same 14 ISO codes as `src/utils/subscriptions.ts`, base `EUR: 1`).
- Exports `createFxService(options?: { fetchImpl?: typeof fetch; ttlMs?: number; timeoutMs?: number })` returning `{ getRates(): Promise<FxRatesSnapshot> }`.
  - Default `ttlMs = 6 * 60 * 60 * 1000` (6 hours), `timeoutMs = 4000`.
  - In-memory cache with in-flight request deduplication (concurrent callers share a single upstream fetch).
  - Fetches `https://api.frankfurter.app/latest?from=EUR` using `AbortSignal.timeout(timeoutMs)`.
  - Validates response JSON has `rates` object with positive finite numbers; merges `{ ...STATIC_FALLBACK_FX_RATES, ...liveRates, EUR: 1 }` so all preset currencies are always present even if Frankfurter omits one (e.g. `UAH`).
  - On any network/timeout/parse failure: returns last known live snapshot if available, otherwise returns static fallback (`source: 'fallback'`) and caches the fallback for a short retry cooldown (`5 * 60 * 1000` ms) so offline deployments don't stall every request.

### `server/auth.ts`
- Add `default_reminder_days: number;` to `UserRow`.
- In `mapUserRow(row)`: add `defaultReminderDays: typeof row.default_reminder_days === 'number' ? row.default_reminder_days : DEFAULT_REMINDER_DAYS`.

### `server/app.ts`
- Extend `CreateAppOptions`: add `fxFetch?: typeof fetch;` and instantiate `const fxService = createFxService({ fetchImpl: options.fxFetch ?? globalThis.fetch });`.
- **Important build rule**: Because `tsconfig.server.json` only includes `server/**/*.ts` and `src/types/finance.ts`, `server/app.ts` MUST NOT import from `src/utils/subscriptions.ts`. Include a self-contained ~35-line UTC calendar helper in `server/app.ts` implementing identical `isValidCalendarDate`, `addDaysIso`, `addMonthsClamped`, and `computeServerSplitBoundaries` logic for `editScope === 'this_and_future'`.

#### Validation Rules (Server-Enforced)
- `name`: trimmed, 1..80 chars.
- `scope`: `'personal' | 'family'`. If `'family'`, caller MUST have a verified `activeFamilyId` from `family_members` (`getVerifiedActiveFamilyId`), else `400`.
- `kind`: `'recurring' | 'one_off'`.
- `amount`: positive finite number `<= VALIDATION_LIMITS.MAX_AMOUNT`, converted to `amount_cents` (`> 0`).
- `currencyCode`: uppercase 3-letter ISO (`^[A-Z]{3}$`), default `'EUR'`.
- `customFxRate`: optional `null | number`; if provided, must be finite, `> 0`, `<= 1_000_000`.
- `startDate` & `endDate`: valid calendar `YYYY-MM-DD` (rejects `2026-02-30`), `endDate >= startDate`, and span `<= 25` years (`endDate <= addMonthsClamped(startDate, 25 * 12)`). For `one_off`, `endDate` is forced/validated equal to `startDate`.
- `frequency`: required for `'recurring'` (`weekly | biweekly | monthly | quarterly | yearly | custom`); must be omitted/null for `'one_off'`.
- `customInterval` (integer `1..365`) & `customUnit` (`days | weeks | months`): required iff `frequency === 'custom'`, otherwise null.
- `websiteDomain`: optional string, sanitized (strip protocol/`www.`/path, lowercase); if non-empty must match `SUBSCRIPTION_DOMAIN_PATTERN` and `<= 120` chars, else `400`.
- `reminderDaysBefore`: optional `null | integer 0..60`.
- `note`: trimmed, `<= 280` chars.

#### Endpoints

1. **`GET /api/fx-rates`** (Public — no auth required so Guest Mode can fetch live cached FX rates)
   - Response `200`: `FxRatesSnapshot`

2. **`GET /api/state`** (`withAuth(..., { approved: true })`)
   - Extend response JSON with:
     - `personalSubscriptions: SubscriptionItem[]` (where `scope = 'personal' AND owner_id = user.uid`, ordered by `created_at ASC`)
     - `familySubscriptions: SubscriptionItem[]` (where `scope = 'family' AND family_id = activeFamilyId`, ordered by `created_at ASC`; `[]` if no verified family)
   - Join/attach `overrides: SubscriptionOverride[]` (ordered by `original_date ASC`) to each subscription.

3. **`PATCH /api/user/preferences`** (`withAuth(...)`, CSRF required)
   - Request body: `{ currencySymbol?: string; defaultReminderDays?: number }` (at least one must be provided; if both omitted → `400`).
   - Validates `currencySymbol` (if present) via `validateCurrencySymbol`, and `defaultReminderDays` (if present) as integer `0..60`.
   - Updates `users` scoped to `WHERE uid = $lastParam` (`req.authUser.uid`).
   - Response `200`: `{ user: UserProfile }`.

4. **`POST /api/subscriptions`** (`withAuth(..., { approved: true })`, CSRF required)
   - Request body: `{ name, scope, kind, amount, currencyCode, customFxRate?, frequency?, customInterval?, customUnit?, startDate, endDate, websiteDomain?, reminderDaysBefore?, note? }`
   - Server sets `id = generateServerId('sub')`, `owner_id = user.uid`, `family_id = scope === 'family' ? activeFamilyId : null`, `status = 'active'`, `status_changed_at = null`.
   - Response `201`: `{ subscription: SubscriptionItem }`.

5. **`PATCH /api/subscriptions/:id`** (`withAuth(..., { approved: true })`, CSRF required)
   - Authorization: Inside `withTransaction`, lock target row `SELECT * FROM subscriptions WHERE id = $1 FOR UPDATE`. If missing → `404`. Verify `canMutateSubscriptionRow(row, user.uid, activeFamilyId)` (personal → `owner_id === user.uid`; family → `activeFamilyId && row.family_id === activeFamilyId`), else `403`.
   - Request body includes `editScope?: SubscriptionEditScope` (defaults to `'all'` for `one_off` or when omitted) plus updated fields and optional `occurrenceDate?: string` and `clearOverrides?: boolean`.
   - Behavior by `editScope`:
     - **`'this'`**:
       - Only valid when `occurrenceDate` is provided and valid `YYYY-MM-DD`.
       - Upserts `subscription_overrides` (`ON CONFLICT (subscription_id, original_date) DO UPDATE`) with `action = 'modify'`, `override_date` (from `startDate` or `overrideDate` if changed from `occurrenceDate`, else `NULL`), `override_amount_cents` (if `amount` changed from series `amount_cents`, else `NULL`), `override_note` (if `note` changed from series `note`, else `NULL`).
       - Response `200`: `{ subscription: SubscriptionItem }`.
     - **`'this_and_future'`**:
       - Requires `row.kind === 'recurring'` and valid `occurrenceDate` that belongs to the existing series (`computeServerSplitBoundaries`). If invalid target → `400`.
       - If `isFirstOccurrence`: updates the existing subscription row in place (same as `'all'` without clearing overrides unless `clearOverrides: true`), returns `{ subscription }`.
       - Otherwise:
         1. Updates existing subscription: `end_date = previousOccurrenceDate`, `updated_at = NOW()`.
         2. Inserts new subscription (`id = generateServerId('sub')`, `owner_id = user.uid`, preserving `scope` and `family_id`, `status = row.status`, `status_changed_at = row.status_changed_at`, `start_date = newStartDate` (defaults to `occurrenceDate` if not explicitly changed), `end_date = newEndDate >= newStartDate`, plus updated fields).
         3. Re-parents existing overrides with `original_date >= occurrenceDate` to the new subscription (`UPDATE subscription_overrides SET subscription_id = $newId, updated_at = NOW() WHERE subscription_id = $oldId AND original_date >= $occurrenceDate`) — unless `clearOverrides === true`, in which case deletes them.
         4. Response `200`: `{ subscription: priorSubscription, splitSubscription: newSubscription }`.
     - **`'all'`**:
       - Updates the subscription row with all validated fields.
       - If `clearOverrides === true`, executes `DELETE FROM subscription_overrides WHERE subscription_id = $1`.
       - Also deletes any overrides whose `original_date < newStartDate OR original_date > newEndDate` to keep override data consistent with new series bounds.
       - Response `200`: `{ subscription: SubscriptionItem }`.

6. **`PATCH /api/subscriptions/:id/status`** (`withAuth(..., { approved: true })`, CSRF required)
   - Request body: `{ status: SubscriptionStatus; effectiveDate?: string; endDate?: string }`
   - Locks row `FOR UPDATE`, checks ownership/family membership (`404`/`403`).
   - If `status === 'active'`: sets `status = 'active', status_changed_at = NULL`.
   - If `status === 'paused' || status === 'cancelled'`: sets `status = $status, status_changed_at = effectiveDate ?? todayDateString()`. If `endDate` is provided (valid `YYYY-MM-DD`, `>= row.start_date`), also updates `end_date = endDate`.
   - Response `200`: `{ subscription: SubscriptionItem }`.

7. **`POST /api/subscriptions/:id/overrides`** (`withAuth(..., { approved: true })`, CSRF required)
   - Request body: `{ originalDate: string; action: 'skip' | 'modify'; overrideDate?: string; overrideAmount?: number; overrideNote?: string }`
   - Locks parent subscription `FOR UPDATE`, checks ownership/family membership (`404`/`403`).
   - Validates `originalDate` (`YYYY-MM-DD`). If `action === 'skip'`, nulls out `override_date`, `override_amount_cents`, `override_note`. If `action === 'modify'`, validates any provided `overrideDate`, `overrideAmount`, `overrideNote`.
   - Upserts into `subscription_overrides` (`ON CONFLICT (subscription_id, original_date) DO UPDATE`).
   - Response `200`: `{ subscription: SubscriptionItem }`.

8. **`DELETE /api/subscriptions/:id/overrides/:originalDate`** (`withAuth(..., { approved: true })`, CSRF required)
   - Locks parent subscription `FOR UPDATE`, checks ownership/family membership (`404`/`403`).
   - Deletes `WHERE subscription_id = $1 AND original_date = $2`.
   - Response `200`: `{ subscription: SubscriptionItem }`.

9. **`DELETE /api/subscriptions/:id`** (`withAuth(..., { approved: true })`, CSRF required)
   - Locks row `FOR UPDATE`, checks ownership/family membership (`404`/`403`).
   - Deletes subscription (cascades `subscription_overrides`).
   - Response `200`: `{ ok: true }`.

10. **`POST /api/sync/guest-data`** (Extend existing atomic idempotent endpoint)
    - Accepts optional `subscriptions?: GuestSubscriptionSyncInput[]` (defaults to `[]`).
    - Caps `subscriptions.length <= VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTIONS` (`500`) and per-item `overrides.length <= VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM` (`200`).
    - Empty payload no-op checks `rawAccounts.length === 0 && rawEntries.length === 0 && rawSubscriptions.length === 0`.
    - Guard existing `INSERT INTO accounts` with `if (validatedAccounts.length > 0)` so guests with only subscriptions sync cleanly.
    - Server unconditionally forces `scope = 'personal'`, `owner_id = user.uid`, `family_id = NULL` on all imported subscriptions.
    - Inserts validated subscriptions & overrides inside the same `withTransaction`, records `subscriptions_imported` in `guest_sync_batches`, and returns `subscriptionsImported` in `GuestSyncResponse` (both fresh sync and idempotent replay).

11. **`DELETE /api/user`** (Account deletion family handover)
    - Include `SELECT family_id AS fid FROM subscriptions WHERE scope = 'family' AND owner_id = $1 AND family_id IS NOT NULL` in Step 2 `affectedFamilyIds`.
    - Step 6: `DELETE FROM subscriptions WHERE owner_id = $1 AND scope = 'personal'`.
    - Step 7 Branch B (preserve family workspace): `UPDATE subscriptions SET owner_id = $1, updated_at = NOW() WHERE scope = 'family' AND family_id = $2 AND owner_id = $3`.

### `security_spec.md`
Add section 8 documenting Subscription Calendar security invariants:
- Auth/approval gate (`withAuth(..., { approved: true })`), CSRF `X-Requested-With: fetch`, verified `family_members` membership for `scope = 'family'`, personal subscription strict owner isolation.
- No server-side favicon fetching (SSRF prevention); only static allowlisted upstream (`https://api.frankfurter.app/latest?from=EUR`) for `GET /api/fx-rates`.
- Exact integer-cent `BIGINT` (`amount_cents`, `override_amount_cents`) and relational `CHECK` constraints in `005_subscriptions.sql`.
- Guest sync unconditionally forces `scope = 'personal'`, `owner_id = user.uid`, `family_id = NULL` on imported subscriptions.

---

## 7. Frontend API Client & Repository Parity

### `src/api.ts`
- Extend `WorkspaceStateResponse` with `personalSubscriptions: SubscriptionItem[]; familySubscriptions: SubscriptionItem[];`.
- Extend `api.updatePreferences` parameter to `{ currencySymbol?: string; defaultReminderDays?: number }`.
- Add methods:
  - `getFxRates: () => request<FxRatesSnapshot>('/api/fx-rates')`
  - `createSubscription: (data: CreateSubscriptionInput) => request<{ subscription: SubscriptionItem }>('/api/subscriptions', { method: 'POST', body: JSON.stringify(data) })`
  - `updateSubscription: (subscriptionId: string, data: UpdateSubscriptionInput) => request<{ subscription: SubscriptionItem; splitSubscription?: SubscriptionItem }>(\`/api/subscriptions/${encodeURIComponent(subscriptionId)}\`, { method: 'PATCH', body: JSON.stringify(data) })`
  - `updateSubscriptionStatus: (subscriptionId: string, data: UpdateSubscriptionStatusInput) => request<{ subscription: SubscriptionItem }>(\`/api/subscriptions/${encodeURIComponent(subscriptionId)}/status\`, { method: 'PATCH', body: JSON.stringify(data) })`
  - `upsertSubscriptionOverride: (subscriptionId: string, data: UpsertSubscriptionOverrideInput) => request<{ subscription: SubscriptionItem }>(\`/api/subscriptions/${encodeURIComponent(subscriptionId)}/overrides\`, { method: 'POST', body: JSON.stringify(data) })`
  - `deleteSubscriptionOverride: (subscriptionId: string, originalDate: string) => request<{ subscription: SubscriptionItem }>(\`/api/subscriptions/${encodeURIComponent(subscriptionId)}/overrides/${encodeURIComponent(originalDate)}\`, { method: 'DELETE' })`
  - `deleteSubscription: (subscriptionId: string) => request<{ ok: boolean }>(\`/api/subscriptions/${encodeURIComponent(subscriptionId)}\`, { method: 'DELETE' })`

### `src/repositories/financeRepository.ts`
- Add `export const GUEST_REMINDER_DAYS_STORAGE_KEY = 'fintrack_reminder_days_v1';`
- Add `export const GUEST_NOTIFIED_OCCURRENCES_KEY = 'fintrack_notified_subs_v1';`
- Extend `WorkspaceFinanceSnapshot` with `personalSubscriptions: SubscriptionItem[]; familySubscriptions: SubscriptionItem[];`.
- Define input interfaces:
  - `CreateSubscriptionInput`: `{ name: string; scope: WorkspaceScope; kind: SubscriptionKind; amount: number; currencyCode: string; customFxRate?: number; frequency?: RecurrenceFrequency; customInterval?: number; customUnit?: CustomRecurrenceUnit; startDate: string; endDate: string; websiteDomain?: string; reminderDaysBefore?: number; note?: string }`
  - `UpdateSubscriptionInput`: `Partial<Omit<CreateSubscriptionInput, 'scope'>> & { editScope?: SubscriptionEditScope; occurrenceDate?: string; clearOverrides?: boolean }`
  - `UpdateSubscriptionStatusInput`: `{ status: SubscriptionStatus; effectiveDate?: string; endDate?: string }`
  - `UpsertSubscriptionOverrideInput`: `{ originalDate: string; action: SubscriptionOverrideAction; overrideDate?: string; overrideAmount?: number; overrideNote?: string }`
- Extend `FinanceRepository`:
  - `createSubscription(input: CreateSubscriptionInput): Promise<{ subscription: SubscriptionItem }>;`
  - `updateSubscription(subscriptionId: string, input: UpdateSubscriptionInput): Promise<{ subscription: SubscriptionItem; splitSubscription?: SubscriptionItem }>;`
  - `updateSubscriptionStatus(subscriptionId: string, input: UpdateSubscriptionStatusInput): Promise<{ subscription: SubscriptionItem }>;`
  - `upsertSubscriptionOverride(subscriptionId: string, input: UpsertSubscriptionOverrideInput): Promise<{ subscription: SubscriptionItem }>;`
  - `deleteSubscriptionOverride(subscriptionId: string, originalDate: string): Promise<{ subscription: SubscriptionItem }>;`
  - `deleteSubscription(subscriptionId: string): Promise<{ ok: boolean }>;`

### `src/repositories/apiRepository.ts`
- Thin delegation to `api.*` for all 6 new `FinanceRepository` methods.

### `src/repositories/localStorageRepository.ts`
- Backward-compatible `GuestStorageEnvelope` (`subscriptions` defaults to `[]` if absent in stored v1 JSON).
- Stores `defaultReminderDays` in `GUEST_REMINDER_DAYS_STORAGE_KEY` (`getDefaultReminderDays()`, `setDefaultReminderDays(days: number)` validating integer `0..60`).
- Rejects `scope === 'family'` in Guest Mode with `'Sign in or create an account to use Family workspaces.'`.
- Enforces `SYNC_MAX_SUBSCRIPTIONS` (`500`) and `SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM` (`200`).
- Implements all 6 subscription methods identically to the backend (including `editScope: 'this' | 'this_and_future' | 'all'` using `computeSplitBoundaries` from `src/utils/subscriptions.ts`).
- `hasGuestData()` returns `true` if `accounts.length > 0 || entries.length > 0 || (subscriptions?.length ?? 0) > 0`.
- `getGuestSummary()` populates `subscriptionCount: (this.envelope.subscriptions ?? []).length`.
- `getSyncPayload()` exports `subscriptions` mapped to `GuestSubscriptionSyncInput[]`.

---

## 8. Frontend UI Components & Navigation

### Palette & Typography Invariants
- Warm editorial palette: `#FAF8F5` canvas, `#FFFFFF` cards, `#E5E0D8` borders, `#0F5338` forest primary accent, `#18181B` ink, `#57534E` secondary text, `#15803D` positive, `#B91C1C` destructive/warning.
- Typography: `Fraunces` for prominent headings & monthly total, `Plus Jakarta Sans` for UI labels, `JetBrains Mono` / `tabular-nums` for all monetary amounts.

### `src/components/SubscriptionsView.tsx`
Props include: `subscriptions: SubscriptionItem[]`, `fxRates: FxRatesSnapshot`, `currencySymbol: string`, `defaultReminderDays: number`, `effectiveWorkspaceView: WorkspaceView`, `hasFamily: boolean`, `isGuestMode: boolean`, `onAddSubscription`, `onEditOccurrence`, `onStatusChange`, `onSkipOccurrence`, `onRestoreOverride`, `onSnoozeOccurrence`, `onDeleteSubscription`, `onUpdateDefaultReminderDays`.

1. **Top Summary Header**:
   - Prominent primary-currency monthly total (`formatCurrency(summary.totalPrimary, currencySymbol)`) in `Fraunces` + `tabular-nums`, with subtitle `Due in <Month Year>` (e.g., `Due in January 2027`).
   - Info popover/toggle (`ⓘ`) explaining that non-primary currencies are converted via cached ECB FX rates (`live` vs `fallback`, last updated timestamp) and displaying the per-currency breakdown (`summary.byCurrency`).
   - Action buttons: `+ Add Subscription` (`bg-[#0F5338] text-white`) and `Reminders` button (opens Global Reminder Settings modal).
2. **In-App Reminder Banner & Browser Notifications**:
   - Evaluates `getDueSoonReminders(...)`.
   - Renders a warm amber/forest due-soon banner listing active, non-skipped occurrences within their advance lead time (`Due today` / `Due in N days`), with quick `Snooze` and `Skip` actions.
   - When Browser Notifications opt-in is enabled (`Notification.permission === 'granted'`), fires a deduplicated `new Notification(...)` once per `occ.key` (persisted in `localStorage` under `GUEST_NOTIFIED_OCCURRENCES_KEY`, pruned to latest 200 keys).
3. **Monthly Calendar Grid Card**:
   - Crisp card (`bg-white border border-[#E5E0D8]`) with subtle top binding notch accents.
   - Header: `<Month Year>` with `<` (prev month), `>` (next month), and `Today` button.
   - `Mon`–`Sun` 7-column grid (ISO week starting Monday).
   - Each day cell renders:
     - **0 items**: clean cell with day number.
     - **1 item**: centered rounded-square favicon (`<img>` with `onError` falling back to `getBrandMonogram`) + small day-number pill at bottom-right.
     - **2 items**: 2 compact favicons side-by-side/overlapping + day-number pill.
     - **3+ items**: 2 favicons + `+N` overflow badge (e.g., `+1`, `+2`) + day-number pill.
     - Today / selected day highlighted with `#0F5338` ring.
   - Clicking/tapping any day with items (or any day) opens the **Day Detail Panel** (inline below/beside calendar on desktop, slide-over/modal on mobile) showing all occurrences on that date in deterministic order (`normalizedAmount` desc, then `createdAt` asc), each displaying favicon/monogram, name, frequency/status pill, original amount + subtle primary-currency equivalent (when non-primary), and quick actions (`Edit`, `Snooze`, `Skip` / `Restore`, `Pause/Resume`, `Cancel`, `Delete`).
4. **Chronological Upcoming List**:
   - Header `Upcoming` with sort select (`By date`, `Amount (High–Low)`, `Amount (Low–High)`, `Name`) and compact filter chips:
     - Kind: `All | Recurring | One-off`
     - Status: `Active | Paused | Cancelled | All` (default `Active`)
     - Currency: `All` + currencies present in user's subscriptions
   - Also displays a separate compact collapsible section or filter view for `Paused / Cancelled` subscriptions when filtered, so users can resume or delete them even when they have no future occurrences.
   - Each row displays favicon/monogram, title, frequency/kind/status pill, formatted date (e.g., `Monday, Jan 18`), quick action buttons (`Pause/Resume`, `Skip`, `Snooze`, `Edit`, `Cancel/Delete`), and right-aligned original amount + subtle converted primary-currency equivalent if non-primary.

### `src/components/SubscriptionModals.tsx`
All modals enforce `role="dialog"`, `aria-modal="true"`, `Escape` and backdrop dismissal when idle, inline error display, and **do NOT wipe user inputs on background state refreshes** (initialize state only when modal opens or target ID changes).

1. **`SubscriptionFormModal`** (Create / Edit):
   - Fields: Name, Website Domain (auto-suggested via `inferDomainFromName` while user hasn't manually edited domain, with live favicon/monogram preview), Type (`Recurring` | `One-off`), Amount, Currency (`CURRENCY_PRESETS`), optional Custom FX Rate (shown when `currencyCode !== primaryCurrencyCode`), Frequency (`weekly`, `biweekly`, `monthly`, `quarterly`, `yearly`, `custom` + interval `1..365` + unit `days | weeks | months`), Start Date, Explicit End Date (hidden/locked to Start Date for `one_off`; for `recurring` includes quick buttons `+6m`, `+1y`, `+2y`, `+5y`), Workspace Scope (`Personal` | `Family`, disabled/hidden in Guest Mode or solo user; immutable on edit), Advance Reminder (`Use default (X days)` checkbox or custom `0..60` days), Note.
   - When submitting edits to an existing `recurring` subscription opened from a specific occurrence, transitions to **`EditScopeModal`** instead of immediately mutating.
2. **`EditScopeModal`**:
   - Radio/card choices:
     - `This occurrence` (`'this'`) — Overrides only this occurrence's date/amount/note.
     - `This and future` (`'this_and_future'`) — Splits series at this date (prior series ends at previous occurrence; new series starts here).
     - `All occurrences` (`'all'`) — Updates the entire series. If `subscription.overrides.length > 0`, displays an amber warning callout noting existing overrides (`N` custom/skipped occurrences) and a checkbox `Reset existing overrides` (`clearOverrides`).
3. **`SnoozeOccurrenceModal`**:
   - Quick buttons (`+1 day`, `+3 days`, `+1 week`) + date picker (`YYYY-MM-DD`) + optional note; submits `upsertSubscriptionOverride({ originalDate, action: 'modify', overrideDate, overrideNote })`.
4. **`ReminderSettingsModal`**:
   - Default advance reminder lead time (`0..60` days) persisted via `api.updatePreferences({ defaultReminderDays })` (or `localStorageRepository.setDefaultReminderDays` in Guest Mode).
   - Browser Notification opt-in toggle (`Notification.requestPermission()` with graceful fallback message when unsupported or denied).

### `src/App.tsx`
- Extend `ActiveSection` to `'overview' | 'ledger' | 'subscriptions' | 'family' | 'profile' | 'admin'`.
- Add `Subscriptions` navigation button to both desktop top nav and mobile nav bar (with a compact numeric badge when `dueSoonCount > 0`).
- Hold state for `personalSubscriptions`, `familySubscriptions`, `fxRates` (fetched once on mount via `api.getFxRates()` with `DEFAULT_FX_RATES_SNAPSHOT` fallback), and `guestDefaultReminderDays`.
- Filter `visibleSubscriptions` by `effectiveWorkspaceView` (`personal` → `personalSubscriptions`; `family` → `familySubscriptions`; `combined` → `[...personalSubscriptions, ...familySubscriptions]`).
- Update `hasGuestData` to include `(guestSummary.subscriptionCount ?? 0) > 0`.
- Wire `SubscriptionsView` and modals into `<main>` when `activeSection === 'subscriptions'`.

---

## 9. Testing & Acceptance Criteria

### Automated Test Requirements
1. **Unit Tests (`src/utils/subscriptions.test.ts`, added to `npm run test:unit`)**:
   - All recurrence frequencies (`weekly`, `biweekly`, `monthly`, `quarterly`, `yearly`, `custom` days/weeks/months) and `one_off`.
   - Explicit `endDate` inclusion/exclusion boundaries.
   - Month-end clamping across standard & leap years (`2026-01-31 → 2026-02-28 → 2026-03-31`, `2028-01-31 → 2028-02-29`).
   - Occasion overrides: `skip` excludes from totals/reminders; `modify` applies date/amount/note and handles cross-month moves.
   - `paused` and `cancelled` halt occurrences after `statusChangedAt` while preserving prior dates.
   - `computeSplitBoundaries` for first occurrence, middle occurrence, and invalid date.
   - Multi-currency normalization (`EUR`, `USD`, `GBP`, custom FX rate override) and `summarizeMonthOccurrences` cent precision.
   - Domain inference, sanitization (rejects invalid URLs/protocols), and `getDueSoonReminders` lead-time filtering.
2. **Guest Repository Tests (`src/repositories/localStorageRepository.test.ts`)**:
   - Subscription CRUD, `this` / `this_and_future` / `all` scoped edits, status changes, skip/restore overrides, `defaultReminderDays` persistence, backward-compatible loading of legacy v1 envelopes without `subscriptions`, and `getSyncPayload()` export.
3. **PostgreSQL API Integration Tests (`server/app.test.ts`, run via `npm run test:api`)**:
   - `GET /api/fx-rates` live fetch caching & offline static fallback.
   - `PATCH /api/user/preferences` updating `defaultReminderDays` and validating bounds (`0..60`).
   - Full subscription lifecycle (`POST`, `GET /api/state`, `PATCH` with `all`, `this`, `this_and_future` split + override re-parenting, `PATCH /status`, `POST/DELETE /overrides`, `DELETE`).
   - Authorization invariants: pending users `403`, personal subscriptions isolated to owner `403`, family subscriptions require verified `family_members` membership `403`.
   - `DELETE /api/user` reassigns family subscriptions to successor member (does not cascade-delete shared family subscriptions).
   - `POST /api/sync/guest-data` atomically & idempotently imports guest subscriptions (including subscriptions-only payload with 0 accounts) and forces `scope = 'personal'`.

### Acceptance Criteria Checklist
- [ ] `npm run lint` passes with zero TypeScript errors across client and server (`strict: true`).
- [ ] `npm run test:unit` passes all unit tests including `src/utils/subscriptions.test.ts` and `src/repositories/localStorageRepository.test.ts`.
- [ ] `npm run test:api` passes all PostgreSQL integration tests in `server/app.test.ts`.
- [ ] `npm run build` succeeds cleanly (`dist/` and `dist-server/`).
- [ ] Calendar renders 1 favicon, 2 favicons, and 2 favicons + `+N` overflow cells cleanly, with monogram fallback on broken/missing favicons.
- [ ] Monthly total accurately sums all active, non-skipped occurrences in the viewed month in the user's primary currency while displaying each item's original currency on rows.
- [ ] Scoped edit prompt offers `This occurrence`, `This and future`, and `All` (with historical override warning).
- [ ] Pausing/cancelling halts future occurrences and advance reminders immediately.
- [ ] Works seamlessly across Personal, Family (authenticated), and Guest Mode (`localStorage` + post-login sync).
