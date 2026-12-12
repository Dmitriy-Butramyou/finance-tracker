# Feature Specification: User Panel & Self-Service Account Management

## 1. Goal & Scope

### Goal
Add a **User Panel** to Patrimoine EUR enabling authenticated users to:
1. Update their **display name** (`displayName`).
2. Update their **email address** (`email`) with case-insensitive uniqueness enforcement.
3. Update their **password** (or set an initial password for Google OAuth-only users).
4. Permanently **delete their account** after confirming inside an irreversible-action confirmation pop-up modal:
   - All of the user's personal data (profile, sessions, personal accounts, personal ledger entries) is permanently deleted.
   - If the user belongs to a **Family workspace**:
     - If **no other participants remain** in `family_members`, the Family workspace and all its family accounts and family ledger entries are permanently deleted.
     - If **one or more other participants remain** in `family_members`, the Family workspace, its shared family accounts, balances, and ledger history remain completely intact.

### Explicit Non-Goals
- Email verification / SMTP confirmation links (self-hosted app has no outbound mail server).
- Account recovery / soft-delete / undo window (deletion is hard-delete and irreversible).
- Admin deleting other users from the Admin Gate (out of scope; self-service only).
- Linking or unlinking Google OAuth accounts from the User Panel.
- Multi-currency changes or financial schema modifications unrelated to user ownership/deletion.

---

## 2. Target File Plan & Non-Overlapping Engineer Slices

Files are partitioned into two strictly disjoint ownership slices so parallel `engineer` subagents never edit the same file.

### Slice 1 — Shared Types, PostgreSQL Migration, Backend API & Integration Tests
| File | Action | Responsibility |
| --- | --- | --- |
| `src/types/finance.ts` | Modify | Add `PASSWORD_MIN_LENGTH`, `PASSWORD_MAX_LENGTH`, `EMAIL_PATTERN` to `VALIDATION_LIMITS`; add `hasPassword: boolean` and `hasGoogle: boolean` to `UserProfile`. |
| `server/migrations/002_user_account_deletion.sql` | Create | Add idempotent migration: case-insensitive email unique index `idx_users_email_lower`; alter `families.created_by` and `entries.created_by_uid` to nullable with `ON DELETE SET NULL`. |
| `server/auth.ts` | Modify | Populate `hasPassword` and `hasGoogle` in `mapUserRow`; add `rotateUserSessions(client, userId)` helper. |
| `server/app.ts` | Modify | Update `ACCOUNT_SELECT` and `ENTRY_SELECT` to `LEFT JOIN users` with `'Former Member'` fallback; handle nullable `families.created_by` and `entries.created_by_uid`; add `PATCH /api/user/profile`, `PATCH /api/user/email`, `PATCH /api/user/password`, `DELETE /api/user`; tighten email validation on `POST /api/auth/register`. |
| `server/app.test.ts` | Modify | Add end-to-end PostgreSQL integration tests covering name/email/password updates, OAuth-only password setup, session rotation, sole-admin protection, multi-member family survival (including cross-workspace transfer survival), and sole-member family cascade deletion. |

### Slice 2 — Frontend API Client, Validation Utilities, User Panel UI & Unit Tests
| File | Action | Responsibility |
| --- | --- | --- |
| `src/api.ts` | Modify | Add typed methods `updateProfile`, `updateEmail`, `updatePassword`, `deleteAccount`. |
| `src/utils/formatters.ts` | Modify | Export pure helpers `normalizeEmail(email: string)` and `isValidEmail(email: string)` using `VALIDATION_LIMITS` from `../types/finance.ts`. |
| `src/utils/formatters.test.ts` | Modify | Add unit tests for `normalizeEmail` and `isValidEmail`. |
| `src/components/UserPanelSection.tsx` | Create | Build `UserPanelSection` (profile summary, separate forms for Display Name, Email, Password, and Danger Zone) plus `DeleteAccountModal` confirmation pop-up. |
| `src/App.tsx` | Modify | Extend `ActiveSection` with `'profile'`; add `User Panel` nav button (desktop + mobile) and clickable user name shortcut in workspace toolbar; wire mutation handlers and clean post-delete sign-out/state reset. |

> **Parallel Coordination Note:** `src/types/finance.ts` is owned solely by Slice 1. If Slice 1 and Slice 2 execute concurrently, Slice 2 must implement strictly against the TypeScript interfaces defined in Section 4 below, and final `npm run lint && npm test && npm run build` verification runs once both slices complete. Alternatively, `src/types/finance.ts` may be committed first before launching both slices.

---

## 3. Data Model & Migrations

### Why a Migration Is Required
Inspection of `server/migrations/001_init.sql` reveals three referential integrity blockers on user deletion:
1. `families.created_by TEXT NOT NULL REFERENCES users(uid)` has **no `ON DELETE` clause** (`NO ACTION` / `RESTRICT`), causing PostgreSQL error `23503` if a family creator deletes their account while other members remain (even if the creator left the family earlier).
2. `entries.created_by_uid TEXT NOT NULL REFERENCES users(uid)` has **no `ON DELETE` clause**, causing error `23503` when deleting a user who recorded entries on a surviving family account.
3. `accounts.owner_id` and `entries.owner_id` have `ON DELETE CASCADE` to `users(uid)`. For `scope = 'family'` accounts/entries created by the deleting user, cascading from `users` would destroy surviving family data unless `owner_id` is reassigned inside the delete transaction first.
4. `users.email` has a case-sensitive `UNIQUE` constraint only; adding a functional unique index on `LOWER(email)` enforces case-insensitive uniqueness at the database layer.

### New Sequential Migration: `server/migrations/002_user_account_deletion.sql`
```sql
-- Support safe user account deletion and case-insensitive email uniqueness

-- 1. Enforce case-insensitive email uniqueness at the database level
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email));

-- 2. Allow families.created_by to be NULL with ON DELETE SET NULL
ALTER TABLE families ALTER COLUMN created_by DROP NOT NULL;

DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     WHERE c.conrelid = 'families'::regclass
       AND c.contype = 'f'
       AND a.attname = 'created_by'
  LOOP
    EXECUTE format('ALTER TABLE families DROP CONSTRAINT %I', con_name);
  END LOOP;

  ALTER TABLE families
    ADD CONSTRAINT fk_families_created_by
    FOREIGN KEY (created_by) REFERENCES users(uid) ON DELETE SET NULL;
END $$;

-- 3. Allow entries.created_by_uid to be NULL with ON DELETE SET NULL
ALTER TABLE entries ALTER COLUMN created_by_uid DROP NOT NULL;

DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
      FROM pg_constraint c
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
     WHERE c.conrelid = 'entries'::regclass
       AND c.contype = 'f'
       AND a.attname = 'created_by_uid'
  LOOP
    EXECUTE format('ALTER TABLE entries DROP CONSTRAINT %I', con_name);
  END LOOP;

  ALTER TABLE entries
    ADD CONSTRAINT fk_entries_created_by_uid
    FOREIGN KEY (created_by_uid) REFERENCES users(uid) ON DELETE SET NULL;
END $$;
```

### Query Updates Required by Nullable References
In `server/app.ts`:
- `ACCOUNT_SELECT`: change `JOIN users u ON u.uid = a.owner_id` to `LEFT JOIN users u ON u.uid = a.owner_id` and select `COALESCE(u.display_name, 'Former Member') AS owner_name`.
- `ENTRY_SELECT`: change `JOIN users u ON u.uid = e.created_by_uid` to `LEFT JOIN users u ON u.uid = e.created_by_uid` and select `COALESCE(u.display_name, 'Former Member') AS created_by_name`.
- `EntryQueryRow.created_by_uid`: type as `string | null`; in `mapEntryRow`: `createdByUid: row.created_by_uid || ''`.
- `GET /api/state` family row type: `created_by: string | null`; map as `createdBy: f.created_by || ''`.
- All monetary columns (`balance_cents`, `amount_cents`) remain untouched as exact `BIGINT` cents; surviving family balances are never modified when a departing user deletes their account.

---

## 4. Interfaces & API Contracts

### 4.1 Shared TypeScript Types (`src/types/finance.ts`)
Add to `VALIDATION_LIMITS`:
```ts
EMAIL_PATTERN: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
PASSWORD_MIN_LENGTH: 8,
PASSWORD_MAX_LENGTH: 128,
```
Extend `UserProfile`:
```ts
export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: ApprovalStatus;
  familyId: string;
  hasPassword: boolean;
  hasGoogle: boolean;
  createdAt: string;
  updatedAt: string;
}
```
In `server/auth.ts`, `mapUserRow(row: UserRow): UserProfile` sets:
- `hasPassword: Boolean(row.password_hash)`
- `hasGoogle: Boolean(row.google_sub)`
(Never expose `password_hash` or `google_sub` to clients.)

Add helper in `server/auth.ts`:
```ts
export async function rotateUserSessions(client: DbClient, userId: string): Promise<string> {
  await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  return createSession(client, userId);
}
```

### 4.2 REST API Endpoints (`server/app.ts`)

All endpoints below:
- Require valid `HttpOnly` session cookie via `withAuth(handler)` (authenticated user; does not expose financial data and cannot alter `role`, `status`, or `family_id`).
- Require `X-Requested-With: fetch` header (enforced globally by existing `/api` CSRF middleware; missing header returns `403`).
- Operate strictly on `req.authUser!.uid` (no `:uid` URL parameter — prevents IDOR).

#### 1. `PATCH /api/user/profile` — Update Display Name
- **Request JSON:**
  ```json
  { "displayName": "Clara Beaumont" }
  ```
- **Validation:**
  - `displayName` trimmed; length must be `1..VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH (100)`.
  - Invalid -> `400 { "error": "Please provide your full name (1–100 characters)." }`
- **Database Operation:**
  - `UPDATE users SET display_name = $1, updated_at = NOW() WHERE uid = $2 RETURNING *`
  - If no row returned -> `404 { "error": "User not found." }`
- **Response `200 OK`:**
  ```json
  { "user": { /* UserProfile */ } }
  ```

#### 2. `PATCH /api/user/email` — Update Email Address
- **Request JSON:**
  ```json
  { "email": "new@domain.eu", "currentPassword": "optional-when-no-password" }
  ```
- **Validation:**
  - Normalize: `email = raw.trim().toLowerCase()`.
  - Must be non-empty, length `<= VALIDATION_LIMITS.EMAIL_MAX_LENGTH (254)`, and match `VALIDATION_LIMITS.EMAIL_PATTERN`. Invalid -> `400 { "error": "Please enter a valid email address." }`.
  - If `email === user.email`: `400 { "error": "New email address must be different from your current email." }`.
  - If `user.password_hash !== null`:
    - `currentPassword` must be a non-empty string verified with `verifyPassword(currentPassword, user.password_hash)` **before** opening the DB transaction (avoids holding pool connections during `scrypt`).
    - Missing or mismatch -> `400 { "error": "Current password is incorrect." }`.
- **Transaction & Locking:**
  - `SELECT * FROM users WHERE uid = $1 FOR UPDATE`
  - If `freshUser.password_hash !== user.password_hash` -> `409 { "error": "Account credentials changed concurrently. Please try again." }`
  - Check uniqueness: `SELECT 1 FROM users WHERE LOWER(email) = $1 AND uid <> $2` -> if found, `409 { "error": "An account with this email address already exists." }`
  - `UPDATE users SET email = $1, updated_at = NOW() WHERE uid = $2 RETURNING *`
  - Rotate sessions via `rotateUserSessions(client, user.uid)` and set fresh session cookie via `setSessionCookie(req, res, newToken)`.
- **Response `200 OK`:**
  ```json
  { "user": { /* UserProfile */ } }
  ```

#### 3. `PATCH /api/user/password` — Change or Set Password
- **Request JSON:**
  ```json
  { "currentPassword": "required-if-hasPassword", "newPassword": "new-secret-password" }
  ```
- **Validation:**
  - `newPassword` must be a string with length between `VALIDATION_LIMITS.PASSWORD_MIN_LENGTH (8)` and `VALIDATION_LIMITS.PASSWORD_MAX_LENGTH (128)`. Invalid -> `400 { "error": "Password must be between 8 and 128 characters." }`.
  - If `user.password_hash !== null`:
    - `currentPassword` must be a non-empty string verified via `verifyPassword(currentPassword, user.password_hash)` **before** opening the transaction. Missing or mismatch -> `400 { "error": "Current password is incorrect." }`.
    - If `newPassword === currentPassword` -> `400 { "error": "New password must be different from your current password." }`.
  - Hash `newPassword` via `hashPassword(newPassword)` **before** opening the transaction.
- **Transaction & Locking:**
  - `SELECT * FROM users WHERE uid = $1 FOR UPDATE`
  - Optimistic check: if `freshUser.password_hash !== user.password_hash` -> `409 { "error": "Account credentials changed concurrently. Please try again." }`
  - `UPDATE users SET password_hash = $1, updated_at = NOW() WHERE uid = $2 RETURNING *`
  - Rotate sessions via `rotateUserSessions(client, user.uid)` and set fresh session cookie via `setSessionCookie(req, res, newToken)`.
- **Response `200 OK`:**
  ```json
  { "ok": true, "user": { /* UserProfile */ } }
  ```

#### 4. `DELETE /api/user` — Permanently Delete Account
- **Request:** No request body required (confirmed via irreversible confirmation pop-up modal; protected by session cookie + `X-Requested-With: fetch` CSRF header).
- **Atomic Transaction & Deadlock-Free Locking (`withTransaction`):**
  1. Acquire advisory transaction lock `SELECT pg_advisory_xact_lock(72839104)` (same lock key as `shouldBootstrapAdmin` in `server/auth.ts` — serializes sole-admin checks and empty-DB re-bootstrap).
  2. Discover **all** family IDs referencing this user (including families the user currently belongs to AND any families where they previously created accounts/entries or the family row itself):
     ```sql
     SELECT DISTINCT fid FROM (
       SELECT family_id AS fid FROM family_members WHERE user_id = $1
       UNION
       SELECT id AS fid FROM families WHERE created_by = $1
       UNION
       SELECT family_id AS fid FROM accounts WHERE scope = 'family' AND owner_id = $1 AND family_id IS NOT NULL
       UNION
       SELECT family_id AS fid FROM entries WHERE scope = 'family' AND (owner_id = $1 OR created_by_uid = $1) AND family_id IS NOT NULL
     ) AS affected
     ORDER BY fid ASC
     ```
  3. Lock all affected `families` in deterministic ascending ID order:
     ```sql
     SELECT id FROM families WHERE id = ANY($1) ORDER BY id FOR UPDATE
     ```
     *(Matches `families -> users` lock order used by `/api/families/join` and `/api/families/leave`, preventing deadlocks.)*
  4. Lock the user row:
     ```sql
     SELECT * FROM users WHERE uid = $1 FOR UPDATE
     ```
     If missing -> `404 { "error": "User not found." }`.
  5. **Sole-Admin Protection Check:**
     If `freshUser.role === 'admin' && freshUser.status === 'approved'`:
     ```sql
     SELECT COUNT(*)::text AS total_others,
            COUNT(*) FILTER (WHERE role = 'admin' AND status = 'approved')::text AS other_admins
       FROM users
      WHERE uid <> $1
     ```
     If `Number(total_others) > 0 && Number(other_admins) === 0`:
     throw `HttpError(409, 'You are the only approved administrator while other users exist. Promote another approved user to Administrator before deleting your account.')`.
     *(If `total_others === 0`, deletion IS permitted so the sole user can reset the instance cleanly.)*
  6. **Personal Data Cleanup (prevents `visible_to_family` CHECK violation):**
     - Clear family sharing on user's personal accounts:
       ```sql
       UPDATE accounts
          SET visible_to_family = FALSE,
              shared_family_id = NULL,
              updated_at = NOW()
        WHERE owner_id = $1 AND scope = 'personal' AND visible_to_family = TRUE
       ```
     - Delete all user's personal accounts (cascades all personal entries; `ON DELETE SET NULL` cleanly clears `counterparty_account_id` on any surviving cross-workspace family transfer entries while preserving `counterparty_account_name`, amounts, and balances):
       ```sql
       DELETE FROM accounts WHERE owner_id = $1 AND scope = 'personal'
       ```
  7. **Family Membership & Conditional Family Deletion / Handover:**
     - Remove user from `family_members`:
       ```sql
       DELETE FROM family_members WHERE user_id = $1
       ```
     - Clear user's `family_id`:
       ```sql
       UPDATE users SET family_id = NULL, updated_at = NOW() WHERE uid = $1
       ```
     - For each locked `fid` in `lockedFamilyIds`:
       - Query earliest remaining participant:
         ```sql
         SELECT user_id
           FROM family_members
          WHERE family_id = $1
          ORDER BY joined_at ASC, user_id ASC
          LIMIT 1
         ```
       - **Branch A — No remaining participants (`rows.length === 0`):**
         - Clear any `shared_family_id` pointing to `fid` (prevents `23514` CHECK violation on `ON DELETE SET NULL`):
           ```sql
           UPDATE accounts
              SET visible_to_family = FALSE,
                  shared_family_id = NULL,
                  updated_at = NOW()
            WHERE shared_family_id = $1
           ```
         - Delete family (cascades all `scope = 'family'` accounts and entries for `fid`):
           ```sql
           DELETE FROM families WHERE id = $1
           ```
         - Set `deletedFamily = true`.
       - **Branch B — One or more remaining participants (`successorUid = rows[0].user_id`):**
         - Reassign `families.created_by` if needed:
           ```sql
           UPDATE families SET created_by = $1, updated_at = NOW()
            WHERE id = $2 AND created_by = $3
           ```
         - Reassign `accounts.owner_id` on surviving family accounts (prevents `ON DELETE CASCADE` wipe):
           ```sql
           UPDATE accounts SET owner_id = $1, updated_at = NOW()
            WHERE scope = 'family' AND family_id = $2 AND owner_id = $3
           ```
         - Reassign `entries.owner_id` on surviving family entries (prevents `ON DELETE CASCADE` wipe):
           ```sql
           UPDATE entries SET owner_id = $1, updated_at = NOW()
            WHERE scope = 'family' AND family_id = $2 AND owner_id = $3
           ```
         - Anonymize `entries.created_by_uid` on surviving family entries:
           ```sql
           UPDATE entries SET created_by_uid = NULL, updated_at = NOW()
            WHERE scope = 'family' AND family_id = $1 AND created_by_uid = $2
           ```
  8. **Delete User Row:**
     - `DELETE FROM users WHERE uid = $1` (cascades all `sessions` rows).
- **Post-Transaction:**
  - `clearSessionCookie(req, res)`.
- **Response `200 OK`:**
  ```json
  { "ok": true, "deletedFamily": true }
  ```

### 4.3 Frontend API Client (`src/api.ts`)
Add to `api`:
```ts
updateProfile: (data: { displayName: string }) =>
  request<{ user: UserProfile }>('/api/user/profile', {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),

updateEmail: (data: { email: string; currentPassword?: string }) =>
  request<{ user: UserProfile }>('/api/user/email', {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),

updatePassword: (data: { currentPassword?: string; newPassword: string }) =>
  request<{ ok: boolean; user: UserProfile }>('/api/user/password', {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),

deleteAccount: () =>
  request<{ ok: boolean; deletedFamily: boolean }>('/api/user', {
    method: 'DELETE',
  }),
```

---

## 5. Frontend Architecture & UX Plan

### 5.1 Navigation & State (`src/App.tsx`)
- Extend `ActiveSection`:
  `type ActiveSection = 'overview' | 'ledger' | 'family' | 'profile' | 'admin';`
- Add a `User Panel` nav button in both the desktop `<nav>` (Zone 2) and mobile navigation bar, styled identically to `Dashboard`, `Accounts & Ledger`, `Family Space`, and `Admin Gate`.
- In the Workspace Toolbar (`Signed in as {userProfile.displayName} · {userProfile.email}`), make `{userProfile.displayName}` a subtle clickable button (`hover:underline cursor-pointer`) that opens `setActiveSection('profile')`.
- Compute `isSoleAdminWithOtherUsers`:
  ```ts
  const isSoleAdminWithOtherUsers =
    userProfile.role === 'admin' &&
    allUsers.length > 1 &&
    allUsers.filter((u) => u.role === 'admin' && u.status === 'approved').length <= 1;
  ```
- Handlers in `App.tsx`:
  - `handleUpdateDisplayName(displayName)` -> calls `api.updateProfile`, calls `refreshWorkspaceState()`, shows toast `"Display name updated."`.
  - `handleUpdateEmail(email, currentPassword?)` -> calls `api.updateEmail`, calls `refreshWorkspaceState()`, shows toast `"Email address updated."`.
  - `handleUpdatePassword(newPassword, currentPassword?)` -> calls `api.updatePassword`, calls `refreshWorkspaceState()`, shows toast `"Password updated. Other active sessions were signed out."`.
  - `handleDeleteAccount()` -> calls `api.deleteAccount()`, resets `userProfile` to `null`, calls `resetCollections()`, resets `activeSection` to `'overview'`, clears `errorBanner`/`toastMessage` (rendering `AuthScreen` cleanly).

### 5.2 User Panel Component (`src/components/UserPanelSection.tsx`)
Follows the warm editorial visual system (`#FAF8F5` canvas, `#FFFFFF` cards, `#E5E0D8` 1px borders, `#0F5338` primary CTA, `#18181B` ink, `#57534E` secondary, `#B91C1C` danger, `Fraunces` display headers, `JetBrains Mono` for email/dates):

1. **Profile Overview Card:**
   - Eyebrow: `Account Settings & Security · {role}`
   - Heading (`font-display text-2xl`): `User Panel`
   - Summary grid (`bg-[#FAF8F5] border border-[#E5E0D8]`): Display Name, Email (`font-mono`), Sign-In Methods (`Email & Password`, `Google`, or both based on `hasPassword`/`hasGoogle`), Family Membership status, Member Since date.
2. **Display Name Form Card:**
   - Full Name input (`maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}`), inline error box, `Save Display Name` button (`bg-[#0F5338]`).
   - Preserves unsaved edits across background state refreshes; syncs when `profile.displayName` updates after save.
3. **Email Address Form Card:**
   - New Email input (`type="email"`, `maxLength={VALIDATION_LIMITS.EMAIL_MAX_LENGTH}`).
   - Current Password input (`type="password"`, required) shown only when `profile.hasPassword === true`.
   - Inline note when `profile.hasGoogle === true`: clarifies Google Sign-In stays linked via Google account ID.
   - Inline error box + `Update Email` button.
4. **Password Form Card:**
   - Heading: `Change Password` (when `hasPassword`) or `Set Account Password` (when `!hasPassword`).
   - Current Password input (only when `hasPassword === true`).
   - New Password input (`minLength={8}`, `maxLength={128}`).
   - Confirm New Password input (client-side equality validation before API call).
   - Security note explaining other sessions will be signed out while keeping this session active.
   - Clears all password fields upon successful update.
5. **Danger Zone Card (`Delete Account`):**
   - Border `border-[#B91C1C]/30`, `#B91C1C` heading with `AlertTriangle`/`Trash2` icon.
   - Explicit warning of irreversible deletion of profile and all personal accounts/entries.
   - Dynamic family impact notice:
     - Not in a family: states personal data will be permanently deleted.
     - Sole family member (`family.memberIds.length <= 1`): explicitly warns that `"{family.name}"` and all its shared accounts & entries will also be permanently deleted.
     - Multi-member family (`family.memberIds.length > 1`): explicitly states that `"{family.name}"` and its shared accounts/entries will remain intact for the other `{family.memberIds.length - 1}` participant(s).
   - If `isSoleAdminWithOtherUsers`: shows an inline warning that another approved user must be promoted to Administrator in `Admin Gate` before deleting this account, and disables the delete button (backed by server `409` enforcement).
   - `Delete My Account` button (`bg-[#B91C1C] hover:bg-[#991B1B] text-white`) — opens `DeleteAccountModal`.

### 5.3 Confirmation Pop-Up Modal (`DeleteAccountModal`, co-located in `UserPanelSection.tsx`)
- Accessibility & modal invariants:
  - `role="dialog"`, `aria-modal="true"`, `aria-labelledby="delete-account-modal-title"`.
  - Dismissible via `Escape` key and backdrop click when not submitting.
  - Inline error message area (`#FEE2E2` / `#B91C1C`) for server errors (e.g., concurrent sole-admin conflict).
  - Never resets state on background refreshes.
- Content:
  - Clear warning banner: `"This action is permanent and cannot be undone."`
  - Bullet list summarizing exact deletion scope (personal accounts/entries + dynamic family deletion or preservation message).
  - Simple confirmation click (no password input required).
  - Footer: `Cancel` button + `Yes, Permanently Delete Account` button (`bg-[#B91C1C]`).

---

## 6. Security, Concurrency & Edge-Case Analysis

| Scenario | Expected Behavior |
| --- | --- |
| Missing `X-Requested-With: fetch` header | Blocked by global `/api` CSRF guard with `403`. |
| Unauthenticated request | Rejected by `withAuth` with `401`. |
| Email duplicate differing only by case (`Alice@Family.EU` vs `alice@family.eu`) | Normalized to lowercase + blocked by `LOWER(email)` query & `idx_users_email_lower` with `409`. |
| Google OAuth-only user (`password_hash === null`) updates email or sets password | Allowed without `currentPassword`; once password is set, `hasPassword` flips to `true` and future email/password updates require `currentPassword`. |
| Wrong `currentPassword` on email or password change | Rejected with `400` (`"Current password is incorrect."`) — avoids `401` so global session-expiry handlers don't mistakenly sign out the user. |
| Stolen session on another browser when password or email changes | `rotateUserSessions` deletes all old `sessions` rows for `uid` and issues a single fresh cookie to the active browser; old cookies immediately fail with `401`. |
| User creates family + family account + family entries, another member joins, then creator deletes account | Family, family account, balances, and all family entries survive intact; `families.created_by`, `accounts.owner_id`, and `entries.owner_id` are reassigned to the earliest remaining member; `entries.created_by_uid` becomes `NULL` and renders as `"Former Member"`. |
| User had previously left a family (where another member remains) and later deletes account | Affected-family discovery unions `families.created_by`, `accounts`, and `entries` in addition to `family_members`, so surviving family data is still reassigned/anonymized cleanly without FK violation or cascade wipe. |
| User made a Personal <-> Family cross-workspace transfer, then deletes account while another member stays | Personal account + personal leg are deleted; surviving family transfer leg retains exact amount/balance/note/counterparty name with `counterparty_account_id = NULL`, and remaining family members can view/edit/delete it cleanly. |
| User is the ONLY participant in a family (even with `visible_to_family = TRUE` personal accounts) and deletes account | Sharing flags cleared first (avoiding `23514` CHECK error), personal accounts deleted, family row deleted (cascading all family accounts & entries). |
| Concurrent `POST /api/families/join` while sole member deletes account | Both transactions acquire `FOR UPDATE` on the `families` row; strictly serialized — either join commits first (member count = 1, family survives) or delete commits first (join returns `404`). No deadlock, no orphaned data. |
| Sole approved Admin deletes account while other users exist | Blocked with `409 Conflict` under `pg_advisory_xact_lock(72839104)`. |
| Sole user in the entire DB (who is Admin) deletes account | Allowed; `users` table becomes empty, and the next registered user cleanly bootstraps as Admin via `shouldBootstrapAdmin`. |

---

## 7. Testing & Acceptance Criteria

### Unit Tests (`src/utils/formatters.test.ts`, run via `npm run test:unit`)
1. `normalizeEmail` trims whitespace and lowercases input cleanly.
2. `isValidEmail` accepts valid emails (including subdomains/plus tags) and rejects empty strings, missing `@`/domain TLD, internal spaces, and strings exceeding `VALIDATION_LIMITS.EMAIL_MAX_LENGTH`.

### PostgreSQL API Integration Tests (`server/app.test.ts`, run via `npm run test:api`)
1. **Profile updates & validation:**
   - Update display name (`PATCH /api/user/profile`) -> reflected in `/api/auth/me`, `/api/state`, family roster `memberNames`, and entry `createdByName`; rejects empty or >100-char names (`400`).
   - Update email (`PATCH /api/user/email`) -> rejects missing/wrong `currentPassword` (`400`), rejects case-insensitive duplicate email (`409`), succeeds with valid `currentPassword`, rotates session cookie (old cookie returns `401`), and login works with the new email.
   - Update password (`PATCH /api/user/password`) -> rejects short (<8) password (`400`), wrong `currentPassword` (`400`), identical password (`400`); succeeds, invalidates prior session cookies, and allows login with new password (old password fails with `401`).
   - Google OAuth-only user (simulated row with `password_hash = NULL, google_sub = 'g_123'`) -> `hasPassword === false`, `hasGoogle === true`; can update email without `currentPassword` and set initial password via `PATCH /api/user/password` -> `hasPassword` becomes `true`.
2. **Account deletion & family preservation vs. cascade:**
   - **Sole-admin guard:** Approved admin cannot delete account while another user exists (`409`). After promoting Bob to admin, Alice can delete herself.
   - **Multi-member family preservation:** Alice creates family `F`, creates family account `FamAcc` (€200), logs family entry, transfers €150 from `Alice Personal` -> `FamAcc` (balance €350), Bob joins `F`. Alice deletes her account (`DELETE /api/user`):
     - Returns `200 { ok: true, deletedFamily: false }`.
     - Alice's session cookie is invalidated (`GET /api/auth/me` returns `{ user: null }`).
     - Alice's user row, personal accounts, and personal entries are completely gone from PostgreSQL.
     - Bob's `GET /api/state` succeeds (`200`): family `F` still exists (`memberIds: [bobUid]`), `FamAcc` still exists with exact balance `€350`, all family entries still exist (with `createdByName: 'Former Member'` on Alice's entries), and Bob can still edit/delete the surviving family entries.
   - **Sole-member family deletion:** Bob (now the sole remaining member of `F`, with a `visible_to_family = TRUE` personal account) deletes his account (`DELETE /api/user`):
     - Returns `200 { ok: true, deletedFamily: true }`.
     - `users`, `sessions`, `families`, `family_members`, `accounts`, and `entries` tables all have `0` rows remaining!
   - **Clean re-bootstrap:** Registering a new user after all users deleted bootstraps as approved `admin`.
3. **CSRF check:** `PATCH /api/user/profile` and `DELETE /api/user` without `X-Requested-With: fetch` return `403`.

### Acceptance Criteria
- [ ] `npm run lint` passes with zero TypeScript errors for both client and server (`strict: true`).
- [ ] `npm run test:unit` passes all unit tests.
- [ ] `npm run test:api` passes all existing and new PostgreSQL integration tests (with `002_user_account_deletion.sql` applied cleanly and idempotently).
- [ ] `npm run build` succeeds cleanly with zero production dependency additions in `package.json`.
- [ ] In the browser, an authenticated user can open `User Panel`, update display name, email, and password with inline validation and feedback, click `Delete My Account`, see the irreversible confirmation pop-up modal (dismissible via Cancel / Escape / backdrop), confirm deletion with a click (no password field), and be cleanly signed out to the login screen with all owned data removed (and family data deleted if and only if no other members remained).

---

## 8. Confirmed Design Decisions

1. **Delete Account pop-up confirmation:** Simple confirmation click without password input (`DELETE /api/user` requires no password body; protected by session cookie + CSRF header + irreversible confirmation modal).
2. **Sole Admin deletion safeguard:** Blocks the sole approved Admin from deleting themselves while other users exist (`409`), while permitting deletion when they are the only user in the database.
3. **Pending / Rejected user UI (`ApprovalGateScreen`):** User Panel lives inside the approved workspace; `ApprovalGateScreen` remains unchanged.
