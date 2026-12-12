# Feature Specification: Guest Mode with Local Storage & Account Sync

## 1. Goal & Scope

### Goal
Enable unauthenticated visitors to use Patrimoine EUR immediately in **Guest Mode** with full core personal ledger functionality persisted in browser `localStorage`, while keeping PostgreSQL strictly reserved for authenticated, administrator-approved accounts. When a guest signs in or registers (via email/password or Google OAuth) and holds an approved session, their local guest dataset migrates cleanly, atomically, and idempotently into their PostgreSQL account.

### Explicit Non-Goals
- Multi-device or cloud sync for unauthenticated guests (Guest Mode is strictly local to the current browser origin).
- Offline-first / PWA conflict resolution or background sync queue for already-authenticated users (authenticated users always read/write directly to PostgreSQL via `ApiRepository`).
- Guest access to Family workspaces, Admin Gate, or server-side User Panel settings (all require an authenticated, approved account).
- Relaxing any server-side security invariant in `security_spec.md` (unapproved users remain strictly blocked from all financial endpoints, including guest sync).
- Adding new production runtime `dependencies` to `package.json` (runtime remains strictly `express` + `pg`).

---

## 2. Current Architecture Analysis

Inspection of the current repository establishes the exact integration points and constraints:

| File | Current Behavior & Relevant Details | Impact of Guest Mode |
| --- | --- | --- |
| `src/App.tsx` (1,979 lines) | Calls `api.getMe()` on mount (`bootstrapSession`, L176). When `!userProfile` (L645), renders a full-page login wall (`AuthScreen`). When `userProfile.status !== 'approved'` (L659), renders `ApprovalGateScreen` with 10s polling (L199). All financial mutations call `api.*` directly (L404–L532). `handleSignOut` (L232) and `handleDeleteUserAccount` (L615) call `resetCollections()`. | Remove `!userProfile` login wall; route account/entry/transfer reads & writes through active `FinanceRepository`; orchestrate post-auth sync across login, registration, Google OAuth callback, and pending->approved transitions; add Guest Banner, Sync Banner, `AuthModal`, and guest-friendly Family/User Panel views. |
| `src/components/AuthAndApprovalGate.tsx` (510 lines) | Exports full-page `AuthScreen` (L31) with `?auth_error=` URL parsing (L41), `api.getAuthProviders()` check, Google OAuth redirect (`/api/auth/google`), and email/password forms; plus `ApprovalGateScreen` (L390). | Refactor auth form into reusable dismissible `AuthModal` (`role="dialog"`, `aria-modal="true"`) with local-data sync preview notice; keep `ApprovalGateScreen` and add preserved-guest-data callout when local guest records exist. |
| `src/components/AccountAndEntryModals.tsx` (1,143 lines) | `AccountModal`, `EntryModal`, `TransferModal`, `ConfirmDeleteModal` are already pure prop-driven components using `VALIDATION_LIMITS` and `roundEUR`. `AccountModal` already disables Family scope and sharing when `hasFamily={false}`. | Zero breaking changes needed! Modals remain storage-agnostic. |
| `src/components/UserPanelSection.tsx` (764 lines) | Authenticated self-service profile, email, password, and irreversible `DeleteAccountModal` calling `DELETE /api/user` (`api.deleteUserAccount`). | Authenticated-only; in Guest Mode, `profile` section renders `GuestUserPanelSection` instead. On `DELETE /api/user`, `App.tsx` resets cleanly to empty Guest Mode. |
| `src/components/FamilyAndAdminViews.tsx` (596 lines) | `FamilyWorkspaceSection` and `AdminApprovalSection` require `profile: UserProfile`. | Authenticated-only; in Guest Mode, `family` section renders `GuestFamilyPromptSection` (including detected `?invite=CODE` prompt), and `admin` nav tab is hidden. |
| `src/api.ts` (220 lines) | Typed `fetch('/api/...')` client setting `X-Requested-With: fetch` on all non-GET/HEAD requests and throwing `ApiError(status, message)`. | Add `api.syncGuestData(payload: GuestSyncRequest)`. |
| `src/types/finance.ts` (104 lines) | Shared by client (`tsconfig.json`) and server (`tsconfig.server.json`). Defines `VALIDATION_LIMITS`, `FinanceAccount`, `LedgerEntry`, `UserProfile`, etc. | Add guest sync batch limits (`SYNC_MAX_ACCOUNTS`, `SYNC_MAX_ENTRIES`, `SYNC_MAX_PAYLOAD_BYTES`) and sync payload/response interfaces. |
| `src/utils/formatters.ts` (254 lines) | Pure EUR math/formatting (`roundEUR`, `getTodayDateString`, `getEntrySignedDelta`, `computeBalanceHistory`, `computeMonthlyGrowth`) using `.ts` relative imports for Node native test runner. | Reused directly by `LocalStorageRepository` (no duplication of rounding/delta logic). |
| `server/app.ts` (1,937 lines) | Global `app.use(express.json({ limit: '100kb' }))` (L261) and global CSRF guard on `/api` (L264). `withAuth(handler, { approved: true })` (L289) enforces `401`/`403`. All mutations run inside `withTransaction` with exact integer `BIGINT` cents and deterministic lock ordering. | Add route-scoped `2mb` JSON body parser for `/api/sync/guest-data` (and `413` JSON handler), plus `POST /api/sync/guest-data` with full validation, idempotency, and single-transaction ACID import. |
| `server/migrations/` | Contains `001_init.sql` and `002_user_account_deletion.sql`. Applied sequentially & idempotently by `runMigrations()` in `server/db.ts`. | Add `server/migrations/003_guest_sync_idempotency.sql`. |
| `security_spec.md` (26 lines) | Authoritative invariants: approval gate, CSRF, family membership, personal/family boundaries, exact cent ACID integrity. | Document `/api/sync/guest-data` under Invariant #1 and add Guest Mode local-only / server-enforced ownership invariants. |
| `package.json` (42 lines) | `"test:unit"` runs only `src/utils/formatters.test.ts` (L17). | Add `src/repositories/localStorageRepository.test.ts` to `"test:unit"`. |

---

## 3. Target File Plan & Strictly Non-Overlapping Engineer Slices

Files are partitioned into **three strictly disjoint ownership slices** so parallel `engineer` subagents never modify the same file.

### Slice 1 — Shared Types, PostgreSQL Migration, Backend Sync API & Integration Tests
| File | Action | Responsibility |
| --- | --- | --- |
| `src/types/finance.ts` | Modify | Add `SYNC_MAX_ACCOUNTS`, `SYNC_MAX_ENTRIES`, `SYNC_MAX_PAYLOAD_BYTES` to `VALIDATION_LIMITS`; export `GuestAccountSyncInput`, `GuestEntrySyncInput`, `GuestSyncRequest`, `GuestSyncResponse`, `GuestStorageEnvelope`, and `GuestDataSummary`. |
| `server/migrations/003_guest_sync_idempotency.sql` | Create | Create `guest_sync_batches` table with composite PK `(user_id, sync_id)`, `ON DELETE CASCADE` to `users(uid)`, imported counts, and `account_id_map JSONB`. |
| `server/app.ts` | Modify | Replace unconditional `express.json({ limit: '100kb' })` with path-aware JSON parsing (`2mb` for `POST /api/sync/guest-data`, `100kb` for all other routes); return `413` JSON on `entity.too.large`; implement `POST /api/sync/guest-data` inside `withAuth(..., { approved: true })` and `withTransaction`. |
| `security_spec.md` | Modify | Add `/api/sync/guest-data` to Invariant #1 route list and document Guest Mode local-only isolation & server-side sync validation invariants. |
| `server/app.test.ts` | Modify | Add end-to-end PostgreSQL integration tests for `POST /api/sync/guest-data` (auth/approval/CSRF gates, happy path with transfers & orphaned transfer leg, additive merge with existing server data, retry & concurrent idempotency, balance mismatch & tampering rejection, rollback atomicity, batch/size bounds, and user-deletion cascade). |

### Slice 2 — Frontend Repository Adapter Layer, API Client & Unit Tests
| File | Action | Responsibility |
| --- | --- | --- |
| `src/api.ts` | Modify | Add `syncGuestData: (payload: GuestSyncRequest) => request<GuestSyncResponse>('/api/sync/guest-data', { method: 'POST', body: JSON.stringify(payload) })`. |
| `src/repositories/financeRepository.ts` | Create | Define `FinanceRepository` interface, `WorkspaceFinanceSnapshot`, input/result types, `GUEST_STORAGE_KEY`, `GUEST_OWNER_ID`, `GUEST_DISPLAY_NAME`. (Uses `.ts` relative import to `../types/finance.ts`.) |
| `src/repositories/localStorageRepository.ts` | Create | Implement `LocalStorageRepository` (injectable `Storage` for Node tests, `crypto.randomUUID()`, exact integer-cent math, `VALIDATION_LIMITS` checks, single-key atomic v1 envelope, `QuotaExceededError` & `SecurityError` in-memory fallback, corrupted JSON recovery, `hasGuestData`, `getGuestSummary`, `getSyncPayload`, `clearGuestData`). (Uses `.ts` relative imports so Node `--experimental-strip-types` runs it natively.) |
| `src/repositories/apiRepository.ts` | Create | Implement `ApiRepository` delegating `FinanceRepository` methods to `src/api.ts`. |
| `src/repositories/localStorageRepository.test.ts` | Create | Comprehensive Node unit tests for `LocalStorageRepository` (CRUD, opening balance entry, targetBalance reconciliation, transfer create/edit/delete, rename & delete cascades, cent precision, validation limits, quota/disabled/corrupted storage resilience, sync payload extraction & clear). |
| `package.json` | Modify | Update `"test:unit"` script to run both `src/utils/formatters.test.ts` and `src/repositories/localStorageRepository.test.ts`. |

### Slice 3 — Frontend Guest UI, Auth Modal, Sync Orchestration & Session Reset
| File | Action | Responsibility |
| --- | --- | --- |
| `src/components/AuthAndApprovalGate.tsx` | Modify | Export dismissible `AuthModal` (supporting `isOpen`, `initialMode`, `pendingInviteCode`, `guestSummary`, `initialError`, `onClose`, `onAuthSuccess`) reusing email/password + Google OAuth form; enhance `ApprovalGateScreen` with optional `guestSummary` callout showing preserved local data pending approval. |
| `src/components/GuestModeViews.tsx` | Create | Create warm-editorial components: `GuestModeBanner`, `SyncStatusBanner` (syncing state + non-destructive retry & confirmed discard controls on error), `GuestFamilyPromptSection` (explaining Family Space requires sign-in + invite code support), and `GuestUserPanelSection` (local storage status, Safari 7-day notice, Sign In/Register CTAs, confirmed Clear Local Guest Data). |
| `src/App.tsx` | Modify | Remove `!userProfile` login wall; wire `LocalStorageRepository` vs `ApiRepository` via `FinanceRepository`; implement unified `syncGuestDataIfPresent()` flow across email login, first-user registration, Google OAuth redirect return, and pending->approved unlock; add cross-tab `storage` event listener; wire `AuthModal`, `GuestModeBanner`, `SyncStatusBanner`, guest Family/User Panel views, and clean logout / account deletion resets. |

> **Parallel Execution Note:** `src/types/finance.ts` is owned exclusively by Slice 1. To avoid transient type errors during parallel execution, either commit `src/types/finance.ts` first before launching Slices 1–3, or have Slices 2 and 3 implement strictly against the exact TypeScript definitions in Section 5.1 below and run `npm run lint && npm test && npm run build` once all three slices complete.

---

## 4. Data Model & PostgreSQL Migration

### Why a Migration Is Required
Guest-to-user sync must be **strictly idempotent** across network timeouts, client retries, double-clicks, and concurrent multi-tab logins. Tracking completed sync batches in PostgreSQL keyed by `(user_id, sync_id)` guarantees that retrying the same guest batch returns `200 OK` without inserting duplicate accounts or ledger entries.

### New Sequential Migration: `server/migrations/003_guest_sync_idempotency.sql`
```sql
-- Idempotency tracking for guest localStorage-to-account data migration

CREATE TABLE IF NOT EXISTS guest_sync_batches (
  user_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
  sync_id TEXT NOT NULL CHECK (char_length(sync_id) BETWEEN 8 AND 128),
  accounts_imported INTEGER NOT NULL CHECK (accounts_imported >= 0),
  entries_imported INTEGER NOT NULL CHECK (entries_imported >= 0),
  account_id_map JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, sync_id)
);

CREATE INDEX IF NOT EXISTS idx_guest_sync_batches_created_at
  ON guest_sync_batches(created_at);
```

### Schema & Integrity Properties
- **Cascade on user deletion:** `user_id REFERENCES users(uid) ON DELETE CASCADE` ensures `DELETE /api/user` automatically removes all sync batch records for a deleted user without extra FK cleanup.
- **No changes to existing financial tables:** `accounts` and `entries` retain all existing `BIGINT` cent columns (`balance_cents`, `amount_cents`) and `CHECK` constraints untouched.
- **User-scoped idempotency:** Primary key `(user_id, sync_id)` prevents cross-user sync ID collisions or probing.
- **Stored mapping:** `account_id_map JSONB` stores `{ "<clientAccountUuid>": "<serverAccId>" }` so idempotent replay responses match the original response payload exactly.

---

## 5. Interfaces & API Contracts

### 5.1 Shared TypeScript Types (`src/types/finance.ts`)

Extend `VALIDATION_LIMITS`:
```ts
export const VALIDATION_LIMITS = {
  // ...existing constants unchanged...
  SYNC_MAX_ACCOUNTS: 100,
  SYNC_MAX_ENTRIES: 5_000,
  SYNC_MAX_PAYLOAD_BYTES: 2 * 1024 * 1024, // 2 MiB
} as const;
```

Add shared guest sync & storage types:
```ts
export interface GuestAccountSyncInput {
  clientId: string;
  name: string;
  category: AccountCategory;
  balance: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface GuestEntrySyncInput {
  clientId: string;
  accountClientId: string;
  type: EntryType;
  amount: number;
  date: string;
  note: string;
  isTransfer: boolean;
  transferGroupClientId: string;
  counterpartyAccountClientId: string;
  counterpartyAccountName: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface GuestSyncRequest {
  syncId: string;
  accounts: GuestAccountSyncInput[];
  entries: GuestEntrySyncInput[];
}

export interface GuestSyncResponse {
  ok: true;
  alreadySynced: boolean;
  accountsImported: number;
  entriesImported: number;
  accountIdMap: Record<string, string>;
}

export interface GuestStorageEnvelope {
  schemaVersion: 1;
  syncId: string;
  updatedAt: string;
  accounts: FinanceAccount[];
  entries: LedgerEntry[];
}

export interface GuestDataSummary {
  accountCount: number;
  entryCount: number;
  totalBalance: number;
  isStorageDegraded: boolean;
}
```

### 5.2 Backend REST Endpoint: `POST /api/sync/guest-data` (`server/app.ts`)

#### Security & Middleware
- **Body Parser:** Replace global `app.use(express.json({ limit: '100kb' }))` with path-aware JSON parsing:
  ```ts
  const defaultJsonParser = express.json({ limit: '100kb' });
  const syncJsonParser = express.json({ limit: VALIDATION_LIMITS.SYNC_MAX_PAYLOAD_BYTES });
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/sync/guest-data') {
      syncJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });
  ```
  In the centralized error handler, detect `(err as { type?: string })?.type === 'entity.too.large'` and respond with `413 { error: 'Request payload exceeds the maximum permitted size.' }`.
- **CSRF Protection:** Enforced by existing global `/api` middleware (`X-Requested-With: fetch` required; missing -> `403`).
- **Auth & Approval Gate:** Wrapped in `withAuth(..., { approved: true })`:
  - Unauthenticated -> `401 { "error": "Authentication required." }`
  - `pending` or `rejected` -> `403 { "error": "Account is awaiting administrator approval." }`

#### Request JSON (`GuestSyncRequest`)
```json
{
  "syncId": "550e8400-e29b-41d4-a716-446655440000",
  "accounts": [
    {
      "clientId": "11111111-1111-4111-8111-111111111111",
      "name": "BNP Paribas",
      "category": "bank",
      "balance": 1250.50,
      "createdAt": "2026-12-01T10:00:00.000Z",
      "updatedAt": "2026-12-05T14:20:00.000Z"
    }
  ],
  "entries": [
    {
      "clientId": "22222222-2222-4222-8222-222222222222",
      "accountClientId": "11111111-1111-4111-8111-111111111111",
      "type": "deposit",
      "amount": 1250.50,
      "date": "2026-12-01",
      "note": "Opening account balance",
      "isTransfer": false,
      "transferGroupClientId": "",
      "counterpartyAccountClientId": "",
      "counterpartyAccountName": "",
      "createdAt": "2026-12-01T10:00:00.000Z",
      "updatedAt": "2026-12-01T10:00:00.000Z"
    }
  ]
}
```

#### Complete Server-Side Validation Rules (Executed Before Opening DB Transaction)
All failures throw `HttpError(400, <clear message>)` and perform zero DB writes:
1. **Batch Envelope:**
   - `syncId` must be a non-empty string, length `8..VALIDATION_LIMITS.ID_MAX_LENGTH (128)`, matching `VALIDATION_LIMITS.ID_PATTERN`.
   - `accounts` must be an array with `length <= VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS (100)`.
   - `entries` must be an array with `length <= VALIDATION_LIMITS.SYNC_MAX_ENTRIES (5000)`.
   - **Empty payload no-op:** If `accounts.length === 0 && entries.length === 0`, return `200 OK` immediately with `{ ok: true, alreadySynced: false, accountsImported: 0, entriesImported: 0, accountIdMap: {} }` without creating a batch row.
   - If `accounts.length === 0 && entries.length > 0`, reject with `400` (`"Entries cannot reference missing accounts."`).
2. **Accounts Validation:**
   - Each account `clientId`: non-empty string (`1..128`, matching `ID_PATTERN`), unique within `accounts` (duplicate -> `400`).
   - `name`: trimmed string, `1..VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH (80)`.
   - `category`: `'bank' | 'cash' | 'savings'`.
   - `balance`: valid EUR amount via `eurToCents(acc.balance, true, true)` (within `±MAX_EUR_AMOUNT`).
   - `createdAt` / `updatedAt`: optional ISO-8601 parseable timestamp (`!Number.isNaN(Date.parse(ts))`), defaulting to current server time if omitted/invalid.
   - Ignore any client-sent `scope`, `ownerId`, `familyId`, `visibleToFamily`, `sharedFamilyId`; server unconditionally assigns `scope = 'personal'`, `owner_id = user.uid`, `family_id = NULL`, `visible_to_family = FALSE`, `shared_family_id = NULL`.
3. **Entries Validation:**
   - Each entry `clientId`: non-empty string (`1..128`, matching `ID_PATTERN`), unique within `entries` (duplicate -> `400`).
   - `accountClientId`: must exist in the payload's `accounts` map (orphan entry -> `400`).
   - `amount`: positive EUR amount via `eurToCents(ent.amount, false, false)` (`> 0` and `<= MAX_EUR_AMOUNT`).
   - `date`: validated via `validateDate(ent.date)` (`YYYY-MM-DD`).
   - `note`: validated via `validateNote(ent.note)` (`<= 280` chars).
   - `isTransfer` & `type` consistency (matching `001_init.sql` CHECK constraint):
     - If `isTransfer === false`: `type` must be `'deposit' | 'withdrawal'`; `transferGroupClientId` must be `''`; `counterpartyAccountClientId` must be `''`.
     - If `isTransfer === true`: `type` must be `'transfer_in' | 'transfer_out'`; `transferGroupClientId` must be non-empty (`1..128`, matching `ID_PATTERN`); `counterpartyAccountName` must be `<= VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH (80)`; if `counterpartyAccountClientId` is non-empty, it MUST exist in payload `accounts` and MUST NOT equal `accountClientId`.
4. **Transfer Group Pair Integrity:**
   - Group all `isTransfer === true` entries by `transferGroupClientId`:
     - **1 leg (orphaned leg from a previously deleted local account):** Valid ONLY if `counterpartyAccountClientId === ''` (or does not reference a live account; if non-empty and missing, rejected above). Preserves `counterpartyAccountName` and stores `counterparty_account_id = NULL`.
     - **2 legs (paired transfer):** Must contain exactly one `'transfer_out'` and one `'transfer_in'`, with identical `amountCents`, identical `date`, and reciprocal account links (`out.accountClientId === in.counterpartyAccountClientId` and `in.accountClientId === out.counterpartyAccountClientId`, with distinct accounts).
     - **> 2 legs or malformed pair:** Reject with `400` (`"Invalid transfer pair in guest sync payload."`).
5. **Exact Cent Balance Verification (Accounting Integrity):**
   - For every account in `accounts`, compute:
     `computedBalanceCents = SUM(entrySignedCents(e.type, e.amountCents))` across all entries targeting `account.clientId`.
   - Verify `Math.abs(computedBalanceCents) <= VALIDATION_LIMITS.MAX_EUR_AMOUNT * 100`.
   - Verify `computedBalanceCents === claimedBalanceCents` (mismatch -> `400 { "error": "Account balance does not match the sum of its ledger entries." }`).
   - Store `computedBalanceCents` in `accounts.balance_cents`.

#### Single PostgreSQL ACID Transaction & Lock Ordering
Inside `withTransaction(pool, async (client) => { ... })`:
1. **Serialize concurrent syncs for this user:**
   ```sql
   SELECT uid FROM users WHERE uid = $1 FOR UPDATE
   ```
   *(Lock hierarchy check: `DELETE /api/user` locks `families -> users`; `/api/sync/guest-data` never locks `families` and only inserts new `accounts`/`entries` after locking `users`. Zero deadlock risk.)*
2. **Idempotency check:**
   ```sql
   SELECT accounts_imported, entries_imported, account_id_map
     FROM guest_sync_batches
    WHERE user_id = $1 AND sync_id = $2
   ```
   If a row exists -> commit/return `200 OK`:
   ```json
   {
     "ok": true,
     "alreadySynced": true,
     "accountsImported": 2,
     "entriesImported": 5,
     "accountIdMap": { "<clientId>": "<serverId>" }
   }
   ```
3. **Generate fresh server IDs & build deterministic maps:**
   - For each account: `serverAccId = generateServerId('acc')`; record `accountIdMap[acc.clientId] = serverAccId`.
   - For each distinct `transferGroupClientId`: `serverTrfId = generateServerId('trf')`.
4. **Insert all `accounts` rows** (with `scope = 'personal'`, `owner_id = user.uid`, `family_id = NULL`, `visible_to_family = FALSE`, `shared_family_id = NULL`, `balance_cents = computedBalanceCents`, preserving validated `created_at` / `updated_at`).
5. **Insert all `entries` rows** (with fresh `generateServerId('ent')`, mapped `account_id`, mapped `transfer_group_id` or `NULL`, mapped `counterparty_account_id` or `NULL`, `scope = 'personal'`, `owner_id = user.uid`, `family_id = NULL`, `created_by_uid = user.uid`, preserving validated `created_at` / `updated_at`).
6. **Record idempotency ledger row:**
   ```sql
   INSERT INTO guest_sync_batches (user_id, sync_id, accounts_imported, entries_imported, account_id_map)
   VALUES ($1, $2, $3, $4, $5::jsonb)
   ```
7. **Commit & respond `200 OK`:**
   ```json
   {
     "ok": true,
     "alreadySynced": false,
     "accountsImported": 2,
     "entriesImported": 5,
     "accountIdMap": { "1111...": "acc_..." }
   }
   ```
   *(If any statement throws, `withTransaction` issues `ROLLBACK` — zero partial inserts.)*

### 5.3 Frontend Repository Interface (`src/repositories/financeRepository.ts`)

```ts
export const GUEST_STORAGE_KEY = 'patrimoine_eur_guest_v1';
export const GUEST_OWNER_ID = 'guest_local';
export const GUEST_DISPLAY_NAME = 'Guest (Local)';

export interface WorkspaceFinanceSnapshot {
  profile: UserProfile | null;
  family: FamilyWorkspace | null;
  personalAccounts: FinanceAccount[];
  familyAccounts: FinanceAccount[];
  sharedPersonalAccounts: FinanceAccount[];
  personalEntries: LedgerEntry[];
  familyEntries: LedgerEntry[];
  sharedPersonalEntries: LedgerEntry[];
  allUsers: UserProfile[];
}

export interface CreateAccountInput {
  name: string;
  category: AccountCategory;
  scope: WorkspaceScope;
  initialBalance: number;
  visibleToFamily: boolean;
}

export interface UpdateAccountInput {
  name?: string;
  category?: AccountCategory;
  visibleToFamily?: boolean;
}

export interface CreateEntryInput {
  accountId: string;
  type: 'deposit' | 'withdrawal';
  amount: number;
  date: string;
  note: string;
  targetBalance?: number;
}

export interface CreateEntryResult {
  entry: LedgerEntry;
  accountName: string;
  nextBalance: number;
  signedDelta: number;
  resolvedType: 'deposit' | 'withdrawal';
  resolvedAmount: number;
}

export interface UpdateEntryInput {
  type: 'deposit' | 'withdrawal';
  amount: number;
  date: string;
  note: string;
}

export interface CreateTransferInput {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  note: string;
}

export interface CreateTransferResult {
  fromName: string;
  toName: string;
  amount: number;
}

export interface FinanceRepository {
  readonly mode: 'guest' | 'authenticated';
  getWorkspaceData(): Promise<WorkspaceFinanceSnapshot>;
  createAccount(input: CreateAccountInput): Promise<{ account: FinanceAccount }>;
  updateAccount(accountId: string, input: UpdateAccountInput): Promise<{ account: FinanceAccount }>;
  deleteAccount(accountId: string): Promise<{ ok: boolean }>;
  createEntry(input: CreateEntryInput): Promise<CreateEntryResult>;
  updateEntry(entryId: string, input: UpdateEntryInput): Promise<{ ok: boolean }>;
  deleteEntry(entryId: string): Promise<{ ok: boolean }>;
  createTransfer(input: CreateTransferInput): Promise<CreateTransferResult>;
}
```

### 5.4 `LocalStorageRepository` Accounting & Persistence Contract (`src/repositories/localStorageRepository.ts`)

1. **Constructor:** `new LocalStorageRepository(storage?: Storage)` — defaults to `globalThis.localStorage` guarded in `try/catch` (handles Safari/Firefox private/restricted mode throwing `SecurityError`). If storage is unavailable, sets `isStorageDegraded = true` and falls back to an in-memory `GuestStorageEnvelope`.
2. **ID Generation:** Uses `crypto.randomUUID()` for `syncId`, account IDs, entry IDs, and `transferGroupId`.
3. **Single-Key Atomic Writes:** Every mutation clones the current envelope, validates all inputs against `VALIDATION_LIMITS`, executes integer-cent math (`Math.round(val * 100)`), enforces `SYNC_MAX_ACCOUNTS` / `SYNC_MAX_ENTRIES`, updates `updatedAt`, and writes once via `storage.setItem(GUEST_STORAGE_KEY, JSON.stringify(nextEnvelope))`.
   - If `setItem` throws `QuotaExceededError` (or any storage write error), the in-memory state is NOT mutated and an Error with user-friendly message (`"Browser local storage is full. Delete old entries or sign in to save your ledger to the server."`) is thrown so the calling modal displays it inline.
4. **Backend Parity Rules:**
   - `createAccount`: enforces `scope === 'personal'` (rejects `'family'`), `visibleToFamily = false`, `ownerId = GUEST_OWNER_ID`, `ownerName = GUEST_DISPLAY_NAME`. If `initialCents !== 0`, creates an `"Opening account balance"` entry on `getTodayDateString()`.
   - `updateAccount`: updates `name`, `category`, `updatedAt`; if `name` changed, updates `accountName` on all entries with `entry.accountId === accountId` AND `counterpartyAccountName` on all entries with `entry.counterpartyAccountId === accountId`.
   - `deleteAccount`: removes the account, cascades removal of all entries where `entry.accountId === accountId`, and clears `counterpartyAccountId = ''` (preserving `counterpartyAccountName`) on surviving entries where `entry.counterpartyAccountId === accountId`.
   - `createEntry`: supports both explicit `deposit`/`withdrawal` and `targetBalance` reconciliation (`deltaCents = targetCents - currentCents`; rejects zero delta or out-of-bounds delta/balance), updates account balance in cents, returns exact `CreateEntryResult`.
   - `updateEntry`: for non-transfers, updates `type`/`amount`/`date`/`note` and adjusts account balance by exact cent diff; for transfers (`isTransfer && transferGroupId`), updates `amount`/`date`/`note` on BOTH entry and sibling (if sibling still exists) and adjusts BOTH account balances atomically.
   - `deleteEntry`: deletes entry (and sibling if transfer) and reverses signed cent delta(s) on the affected account(s).
   - `createTransfer`: requires two distinct existing accounts, creates `transfer_out` + `transfer_in` legs sharing a `crypto.randomUUID()` `transferGroupId` with default notes (`Transfer to ${to.name}` / `Transfer from ${from.name}`), deducts from source and adds to destination in exact cents.
5. **Sync Helper Methods (on `LocalStorageRepository`):**
   - `hasGuestData(): boolean` — true iff `accounts.length > 0 || entries.length > 0`.
   - `getGuestSummary(): GuestDataSummary` — returns `{ accountCount, entryCount, totalBalance, isStorageDegraded }`.
   - `getSyncPayload(): GuestSyncRequest | null` — returns `null` when empty, or normalized `GuestSyncRequest` mapping `FinanceAccount` -> `GuestAccountSyncInput` and `LedgerEntry` -> `GuestEntrySyncInput`.
   - `clearGuestData(): void` — removes `GUEST_STORAGE_KEY` from storage and resets in-memory fallback (so any subsequent guest activity mints a fresh `syncId`).
   - `reloadFromStorage(): void` — re-reads and validates `GUEST_STORAGE_KEY` (used by cross-tab `storage` listener); if JSON is corrupted or wrong schema, resets cleanly to an empty envelope and sets a recoverable warning flag (`hadCorruptedData`).

---

## 6. Frontend State Machine & UX Design

### 6.1 Application Lifecycle State Machine

```text
[bootstrapping] (GET /api/auth/me)
  ├── user === null ──────────────────────────► [guest] (LocalStorageRepository)
  │                                               │
  │                                               ├─ User opens AuthModal & logs in / registers / Google OAuth
  │                                               │
  ├── user.status !== 'approved' ─────────────► [approval_gate] (ApprovalGateScreen)
  │     ▲                                         │   • localStorage guest data PRESERVED untouched
  │     │                                         │   • Polls /api/auth/me every 10s
  │     │                                         ├─ Admin approves user ──────────────────────┐
  │     │                                         └─ User clicks Sign Out ──► [guest]          │
  │     │                                            (unsynced local guest data preserved)     │
  │                                                                                            ▼
  └── user.status === 'approved' ─────────────► [approved] (ApiRepository) ◄───────────────────┘
                                                  │
                                                  ├─ On transition into approved (login / 1st-user register /
                                                  │  OAuth return / pending->approved):
                                                  │    if localRepo.hasGuestData():
                                                  │      syncStatus = 'syncing'
                                                  │      POST /api/sync/guest-data
                                                  │        ├─ 200 OK ──► localRepo.clearGuestData()
                                                  │        │             refreshWorkspaceState()
                                                  │        │             toast("Synced X accounts & Y entries")
                                                  │        └─ Error  ──► KEEP localStorage intact!
                                                  │                      refreshWorkspaceState()
                                                  │                      syncStatus = 'error' (Retry / Discard banner)
                                                  │
                                                  ├─ User clicks Sign Out (POST /api/auth/logout)
                                                  │    ──► clear all React state, modals, filters, banners
                                                  │        return to [guest] (empty if synced)
                                                  │
                                                  └─ User deletes account (DELETE /api/user)
                                                       ──► clear all React state + localRepo.clearGuestData()
                                                           return to [guest] (completely empty)
```

### 6.2 UI & Visual Design (Warm Editorial System Preserved)

All new UI elements strictly use `#FAF8F5` canvas, `#FFFFFF` cards, `#E5E0D8` 1px borders, `#0F5338` forest primary accent, `#18181B` ink, `#57534E` secondary text, `#15803D` gain, `#B91C1C` loss, `Fraunces` headings, and `JetBrains Mono` / `tabular-nums` figures:

1. **Guest Mode Banner (`GuestModeBanner` in `src/components/GuestModeViews.tsx`):**
   - Placed directly below the sticky `<header>` (above `<main>`) when `!userProfile`.
   - Subtle `#F3F0EA` background with `border-b border-[#E5E0D8]`, small local-storage icon (`HardDrive`), concise copy:
     `"Guest Mode — Your data is saved locally in this browser. Sign in or create an account to back up and sync your ledger."`
   - If `guestSummary.accountCount > 0 || guestSummary.entryCount > 0`: shows compact mono count (`2 accounts · 5 entries local`).
   - If `guestSummary.isStorageDegraded`: shows amber inline note that browser storage is blocked and records exist only for this tab session.
   - Right-aligned CTAs: `"Sign In"` (secondary white/border button) and `"Create Account"` (primary `#0F5338` button) — opening `AuthModal` in `'signin'` or `'signup'` mode.
2. **Workspace Toolbar in Guest Mode (`src/App.tsx`):**
   - Left: `Personal` scope pill + `"Guest Mode · Saved locally in this browser"` + `Personal: €X.XX`.
   - Right: `New Account`, `Transfer EUR`, and `"Sign In / Sync"` button (replacing `"Sign Out"`).
3. **Auth Modal (`AuthModal` in `src/components/AuthAndApprovalGate.tsx`):**
   - `role="dialog"`, `aria-modal="true"`, `aria-labelledby="auth-modal-title"`, `Escape` & backdrop dismissal when `!loading`.
   - Segmented switch: `Sign In` / `Create Account`.
   - Google OAuth button (`Continue with Google`) when `googleEnabled === true` (navigates to `/api/auth/google`, carrying `?invite=...` if present; `localStorage` automatically survives the full-page redirect).
   - If `guestSummary.accountCount > 0 || guestSummary.entryCount > 0`, displays a reassuring `#FAF8F5` callout:
     `"Sync ready: Your ${accountCount} local account(s) and ${entryCount} ledger entry(ies) will migrate automatically once your account is approved."`
   - If URL has `?auth_error=...` on initial load, `App.tsx` parses/strips the query param and opens `AuthModal` with the decoded error message immediately.
4. **Sync Status Banner (`SyncStatusBanner` in `src/components/GuestModeViews.tsx`):**
   - Shown for approved authenticated users while `syncStatus === 'syncing'` (`"Syncing your local guest data to your account..."` with spinner) or `syncStatus === 'error'`:
     - Shows the exact failure reason + count of preserved local records.
     - `"Retry Sync"` button (`#0F5338`) — retries `POST /api/sync/guest-data` with the exact same `syncId`.
     - `"Discard Local Data"` secondary button — opens inline confirmation (`"Permanently delete local browser copy?"`) so users are never trapped by corrupted local data, while never silently discarding anything.
5. **Restricted Views in Guest Mode:**
   - **Family Space (`GuestFamilyPromptSection`):** Editorial card explaining collaborative Family workspaces require an approved account, highlighting `pendingInviteCode` if present, with `"Sign In"` and `"Create Account"` buttons.
   - **User Panel (`GuestUserPanelSection`):** Displays local storage summary (accounts, entries, total EUR, storage health), Safari ITP 7-day browser eviction notice, `"Sign In to Sync"` / `"Create Account to Sync"` CTAs, and a Danger Zone `"Clear Local Guest Data"` button guarded by `ConfirmDeleteModal`.
   - **Admin Gate:** Hidden from navigation when `!userProfile` (only shown when `userProfile?.role === 'admin'`).
6. **Footer in Guest Mode:**
   - Displays `Mode: Guest (Local Storage)` instead of `Role / Status`.

---

## 7. Security, Concurrency & Comprehensive Edge-Case Checklist

| # | Edge Case / Scenario | Required Behavior & Safeguard |
| --- | --- | --- |
| 1 | **Safari ITP 7-day `localStorage` eviction** | Safari's Intelligent Tracking Prevention evicts script-writable `localStorage` after 7 days of no user interaction on the origin. Mitigated via: (a) clear persistent Guest Mode Banner urging sign-up/backup, (b) explicit 7-day browser-eviction notice in `GuestUserPanelSection`, and (c) graceful boot into an empty guest workspace if Safari evicted the key (no crash). |
| 2 | **Duplicate prevention & retry idempotency** | `LocalStorageRepository` generates a stable `syncId = crypto.randomUUID()` per guest dataset and preserves it across failed attempts. `POST /api/sync/guest-data` locks `users WHERE uid = $1 FOR UPDATE`, checks `guest_sync_batches(user_id, sync_id)`, and returns `200 { alreadySynced: true }` on retries, double-clicks, or post-commit network timeouts without inserting duplicates. |
| 3 | **Partial sync failures & ACID rollback** | All inserts (`accounts`, `entries`, `guest_sync_batches`) execute inside a single `withTransaction(pool, ...)`. Any SQL error, constraint violation, or validation error triggers `ROLLBACK` — zero partial records in PostgreSQL. Frontend keeps `localStorage` untouched on non-200 responses and shows the non-destructive `SyncStatusBanner` with `"Retry Sync"`. |
| 4 | **`localStorage` quota exceeded / disabled / private browsing / corrupted JSON** | • `QuotaExceededError` on `setItem`: mutation aborts cleanly without mutating in-memory state and surfaces a clear error message inside the modal.<br>• `SecurityError` (cookies/storage blocked): `LocalStorageRepository` degrades gracefully to an in-memory store, sets `isStorageDegraded = true`, and displays a banner warning that data will not survive reload.<br>• Corrupted JSON or invalid schema in `localStorage`: caught inside `try/catch`, resets safely to an empty v1 envelope (avoiding white-screen crash) and surfaces a non-fatal notice. |
| 5 | **Cross-tab storage sync & concurrent tab login conflicts** | • In Guest Mode, `App.tsx` subscribes to `window.addEventListener('storage', ...)` on `GUEST_STORAGE_KEY` and refreshes local collections whenever another tab mutates guest data (existing modal `initializedKeyRef` guards prevent wiping open forms).<br>• If Tab A and Tab B both log in and trigger `POST /api/sync/guest-data` simultaneously with the same `syncId`, the `SELECT uid FROM users FOR UPDATE` row lock serializes them: Tab A imports & commits, Tab B sees the committed `guest_sync_batches` row and returns `alreadySynced: true` with zero duplicates. |
| 6 | **Google OAuth full-page redirect flow** | Clicking `Continue with Google` navigates away to `/api/auth/google` -> Google -> `/api/auth/google/callback` -> redirects to `/` (or `/?invite=CODE` / `/?auth_error=...`). Browser `localStorage` is origin-scoped and survives the full-page redirect intact. On return, `bootstrapSession()` fetches `/api/auth/me`: if approved, automatically runs `syncGuestDataIfPresent()`; if pending, renders `ApprovalGateScreen` while preserving `localStorage`; if `?auth_error=` is present, opens `AuthModal` with the error while keeping guest data intact. |
| 7 | **Pending-approval & rejected user registration** | Per `security_spec.md` Invariant #1, the 2nd+ registered user starts `pending` and receives `403` on `/api/state` and `/api/sync/guest-data`. Frontend MUST NOT call `/api/sync/guest-data` or clear `localStorage` while `status !== 'approved'`. `ApprovalGateScreen` informs the user their local data is safely preserved. As soon as an Admin approves them (detected by 10s poll or manual refresh), `bootstrapSession()` sees `status === 'approved'` and immediately migrates their preserved `localStorage` data! |
| 8 | **Logout & account deletion (`DELETE /api/user`) cleanup** | • **Approved user logout (`handleSignOut`):** Calls `POST /api/auth/logout`, clears `userProfile`, all collections, `familyWorkspace`, `allUsers`, `activeSection` -> `'overview'`, `workspaceView` -> `'personal'`, all open modals (`accountModalOpen`, `entryModalOpen`, `transferModalOpen`, `deleteTarget`), search/filters, error/toast banners, and `syncState`. Never writes any authenticated user data to `localStorage`.<br>• **Pending user logout:** Signs out the pending session cookie and returns to Guest Mode while preserving their unsynced pre-registration `localStorage` data.<br>• **Account deletion (`handleDeleteUserAccount`):** Calls `DELETE /api/user` (PostgreSQL `ON DELETE CASCADE` also cleans up `guest_sync_batches`), clears all React state AND calls `localRepository.clearGuestData()` to guarantee a clean empty Guest Mode workspace. |
| 9 | **Existing user logging in with both server data and local guest data** | Additive merge: `POST /api/sync/guest-data` assigns fresh server IDs (`acc_*`, `ent_*`, `trf_*`) and inserts guest personal accounts/entries alongside the user's pre-existing PostgreSQL accounts/entries. Existing balances and histories are never overwritten or merged by name. After `200 OK`, `localStorage` is cleared and `refreshWorkspaceState()` displays the full combined personal + family portfolio. |
| 10 | **Empty guest payload no-op** | Frontend skips calling `POST /api/sync/guest-data` when `!localRepository.hasGuestData()`. Server also treats `{ syncId, accounts: [], entries: [] }` as a `200 OK` no-op (`accountsImported: 0, entriesImported: 0`) without writing to `guest_sync_batches`. |
| 11 | **Invalid or tampered local payload rejection** | Server validates every field strictly: rejects forged `scope = 'family'`, ignores client `ownerId`/`familyId`/`visibleToFamily`, rejects missing/duplicate `clientId`, rejects out-of-range EUR amounts (`> MAX_EUR_AMOUNT` or `<= 0` on entries), rejects malformed dates/notes/categories, rejects broken transfer pairs (mismatched amounts/dates, same-direction legs, self-transfers, >2 legs), rejects `balance !== SUM(entries)` discrepancies (`400`), rejects batches exceeding `SYNC_MAX_ACCOUNTS`/`SYNC_MAX_ENTRIES` (`400`), rejects bodies > 2 MiB (`413`), and rejects missing CSRF header (`403`). |

---

## 8. Testing & Acceptance Criteria

### 8.1 Unit Tests (`src/repositories/localStorageRepository.test.ts`, run via `npm run test:unit`)
1. **Account CRUD & Opening Balance:** Creating a `€500.25` personal account produces an `"Opening account balance"` deposit entry and exact balance `500.25`; creating a `€0` account creates 0 entries; rejecting `scope: 'family'` and invalid names/categories/amounts.
2. **Rename & Delete Cascades:** Renaming an account updates `accountName` on its entries and `counterpartyAccountName` on counterparty transfer legs; deleting an account removes its entries and clears `counterpartyAccountId` (preserving `counterpartyAccountName`) on surviving transfer legs.
3. **Entry CRUD & Set-Balance Reconciliation:** Deposits, withdrawals, floating-point cent precision (`0.1 + 0.2 === 0.3`), `targetBalance` gain/loss calculation, zero-delta rejection, editing entry type/amount updates balance accurately, deleting entry reverses balance.
4. **Transfer Lifecycle:** Creating a transfer generates paired `transfer_out`/`transfer_in` legs with shared UUID `transferGroupId`; editing one leg synchronizes amount/date/note and balances on both accounts; deleting one leg removes both legs and restores both balances; self-transfer rejected.
5. **Storage Resilience:**
   - Simulated `QuotaExceededError` on `setItem` throws a clear error without corrupting prior state.
   - Simulated `SecurityError` (unavailable storage) activates in-memory fallback with `isStorageDegraded: true` and full CRUD still works.
   - Corrupted JSON in `localStorage` recovers cleanly to empty v1 envelope without throwing.
6. **Sync Payload & Clear:** `hasGuestData()`, `getGuestSummary()`, `getSyncPayload()` return exact normalized payloads with stable `syncId`; `clearGuestData()` wipes `GUEST_STORAGE_KEY` and generates a new `syncId` for subsequent guest records.

### 8.2 PostgreSQL API Integration Tests (`server/app.test.ts`, run via `npm run test:api`)
1. **Security Gates:**
   - Unauthenticated `POST /api/sync/guest-data` -> `401`.
   - Missing `X-Requested-With: fetch` -> `403`.
   - `pending` user `POST /api/sync/guest-data` -> `403` (zero rows inserted).
   - `rejected` user `POST /api/sync/guest-data` -> `403`.
2. **Happy Path & Transfer Integrity:**
   - Approved user imports 2 personal accounts (Bank + Cash), deposits, withdrawals, a paired internal transfer, and an orphaned single-leg transfer (where counterparty account was deleted locally):
     - Returns `200 { ok: true, alreadySynced: false, accountsImported: 2, entriesImported: N, accountIdMap }`.
     - `GET /api/state` returns exact balances, preserved dates/notes, linked server `transferGroupId` on paired legs, `counterpartyAccountId: ''` with preserved `counterpartyAccountName` on orphaned leg, and all rows owned by `user.uid` with `scope: 'personal'`, `visibleToFamily: false`.
     - Editing/deleting an imported transfer leg via `PATCH`/`DELETE /api/entries/:id` adjusts both imported accounts atomically.
3. **Additive Merge with Existing Data:**
   - Existing user with pre-existing PostgreSQL account `Main Bank (€1000)` syncs guest batch containing `Main Bank (€250)` + `Cash (€50)` -> all 3 accounts exist independently with exact total `€1300`.
4. **Idempotency (Sequential Retry & Concurrent Double-Submit):**
   - Re-submitting the same `syncId` returns `200 { ok: true, alreadySynced: true }` with identical `accountIdMap` and zero duplicate rows in `accounts`/`entries`.
   - Sending two parallel `Promise.all` requests with the same `syncId` results in exactly one import (`alreadySynced: false` on one, `alreadySynced: true` on the other) and exact row counts.
5. **Validation, Tampering & Atomic Rollback:**
   - Balance mismatch (`account.balance = 999` when entries sum to `100`) -> `400`, zero rows inserted.
   - Malformed transfer pair (mismatched amounts / duplicate `transfer_out` / self-transfer) -> `400`, zero rows inserted.
   - Entry referencing nonexistent `accountClientId` -> `400`, zero rows inserted.
   - Batch exceeding `SYNC_MAX_ACCOUNTS` -> `400`.
   - Empty batch `{ syncId, accounts: [], entries: [] }` -> `200` no-op, zero `guest_sync_batches` rows created.
6. **Account Deletion Cascade:**
   - After syncing guest data, user calls `DELETE /api/user` -> `guest_sync_batches` rows for that user are automatically removed (`0` rows remaining).

### 8.3 Acceptance Criteria
- [ ] `npm run lint` passes with zero TypeScript errors across client and server (`strict: true`).
- [ ] `npm run test:unit` passes all tests in `formatters.test.ts` and `localStorageRepository.test.ts`.
- [ ] `npm run test:api` passes all existing and new PostgreSQL integration tests (with `003_guest_sync_idempotency.sql` applied idempotently).
- [ ] `npm run build` succeeds cleanly with zero additions to production `dependencies` in `package.json`.
- [ ] **Browser E2E Verification:**
  - Unauthenticated visitor lands directly on the Dashboard (no login wall), sees the subtle Guest Mode banner, creates 2 accounts, logs deposits/withdrawals/`= Set Balance`, executes a transfer, views updated Recharts charts and filterable Ledger, and reloads the page with all data persisted via `localStorage`.
  - Clicking `Family Space` or `User Panel` in Guest Mode displays helpful sign-in/sync prompts without errors; `Clear Local Guest Data` works with confirmation.
  - Registering as the first user (auto-approved Admin) immediately syncs guest data via `POST /api/sync/guest-data`, clears `patrimoine_eur_guest_v1` from `localStorage`, shows sync confirmation toast, and displays all migrated accounts/entries from PostgreSQL.
  - Registering as a second user (`pending`) keeps guest data in `localStorage` while on `ApprovalGateScreen`; once approved by Admin, auto-syncs cleanly on approval unlock and clears `localStorage`.
  - Logging out clears all user state in memory and returns cleanly to an empty Guest Mode workspace with zero leaked records in UI or `localStorage`.
  - Deleting an account via `User Panel` returns cleanly to an empty Guest Mode workspace.

---

## 9. Open Design Decisions Requiring User Confirmation

1. **Additive Merge on Existing-User Login:** When an existing user with PostgreSQL accounts logs in while holding local guest data, this spec performs an automatic **additive merge** (appending guest accounts as new personal accounts rather than overwriting or merging by name). Confirm if automatic additive sync is preferred over a confirmation dialog asking "Merge vs. Discard".
2. **Pending User Sign-Out Behavior:** When a `pending` user signs out from `ApprovalGateScreen` before being approved, this spec preserves their unsynced guest `localStorage` so they can continue budgeting locally until approved (while an approved user signing out always enters an empty Guest Mode). Confirm this distinction matches expectations.
3. **Sync Batch Caps:** Confirm `SYNC_MAX_ACCOUNTS = 100`, `SYNC_MAX_ENTRIES = 5000`, and `SYNC_MAX_PAYLOAD_BYTES = 2 MiB` are appropriate limits for guest migration payloads.
