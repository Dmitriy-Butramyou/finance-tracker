# Payload-First Security TDD Specification (`security_spec.md`)

## 1. Data Invariants

1. **Admin Approval Gate Invariant**: No user with `status != 'approved'` on `/users/{uid}` (except the verified bootstrapped admin matching the salted SHA-256 digest) may read, list, create, update, or delete any document in `/families`, `/accounts`, or `/entries`.
2. **Self-Privilege Prevention Invariant**: When registering `/users/{userId}`, non-admin users MUST create their profile with `role == 'user'`, `status == 'pending'`, and `uid == request.auth.uid`. Users cannot promote themselves to `'approved'` or `'admin'`.
3. **PII Isolation Invariant**: `/users/{userId}` documents contain user email addresses and can only be read (`get`) by the document owner (`request.auth.uid == userId`) or an approved Admin (`isAdmin()`). Blanket `isSignedIn()` reads on `/users` are strictly prohibited.
4. **Personal vs. Family Workspace Boundary Invariant**:
   - Any `/accounts/{accountId}` or `/entries/{entryId}` with `scope == 'personal'` requires `ownerId == request.auth.uid` and `familyId == ''`. Even members of the same Family cannot read or mutate another member's personal accounts or entries.
   - Any `/accounts/{accountId}` or `/entries/{entryId}` with `scope == 'family'` requires `familyId != ''` and `familyId == get(/databases/$(database)/documents/users/$(request.auth.uid)).data.familyId`.
5. **Strict Schema, Key Allowlist & Size Boundary Invariant**: Every `create` and `update` must validate exact keys (`hasAll` + `hasOnly`), field types, string `.size()` limits, numeric bounds, and regex ID patterns (`isValidId`).

## 2. The "Dirty Dozen" Payloads

1. **Payload 1 (Self-Approval Escalation on Signup)**: A new non-admin user tries to create `/users/attacker_1` with `{ status: "approved", role: "admin" }`. -> `PERMISSION_DENIED`
2. **Payload 2 (Unverified Admin Email Spoof)**: An attacker whose email matches the bootstrapped admin digest but with `email_verified: false` attempts to approve themselves or list `/users`. -> `PERMISSION_DENIED`
3. **Payload 3 (Pending User Financial Read/Write)**: A user with `status: "pending"` attempts to create a personal account in `/accounts/acc_1`. -> `PERMISSION_DENIED`
4. **Payload 4 (PII Blanket Read on `/users`)**: Approved user `user_a` attempts to `get` `/users/user_b` to harvest their email address. -> `PERMISSION_DENIED`
5. **Payload 5 (Family Member Snooping on Personal Account)**: Approved user `user_b` (who shares `familyId: "FAM12345"` with `user_a`) attempts to read `user_a`'s personal account (`scope: "personal", ownerId: "user_a"`). -> `PERMISSION_DENIED`
6. **Payload 6 (Cross-Family Account Mutation)**: Approved user `user_c` in `familyId: "FAM99999"` attempts to log an entry or read an account belonging to `familyId: "FAM12345"`. -> `PERMISSION_DENIED`
7. **Payload 7 (Shadow Field Injection on Account Update)**: Approved owner updates `/accounts/acc_1` with `{ balance: 500, isVerified: true }`. -> `PERMISSION_DENIED`
8. **Payload 8 (Value Poisoning on Account Balance)**: Approved owner updates `/accounts/acc_1` with `{ balance: "ONE_MILLION_EUR" }` (wrong type). -> `PERMISSION_DENIED`
9. **Payload 9 (Immortal Field Mutation)**: Approved owner updates `/entries/ent_1` and tries to alter `createdAt` or `ownerId`. -> `PERMISSION_DENIED`
10. **Payload 10 (Negative or Zero Entry Amount)**: Approved owner creates `/entries/ent_1` with `amount: -50` or `amount: 0`. -> `PERMISSION_DENIED`
11. **Payload 11 (Unbounded Array Injection on Family)**: Approved user updates `/families/FAM12345` with 25 items in `memberIds` (exceeding max 20). -> `PERMISSION_DENIED`
12. **Payload 12 (ID Poisoning Attack)**: Approved user attempts to create `/accounts/bad..id$%` or an ID exceeding 128 chars. -> `PERMISSION_DENIED`
