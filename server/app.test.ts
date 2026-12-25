import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../dist-server/server/app.js';
import {
  createSession,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../dist-server/server/auth.js';
import { createPool, runMigrations } from '../dist-server/server/db.js';

const DATABASE_URL = process.env.DATABASE_URL;

interface JsonResponse {
  status: number;
  body: Record<string, any>;
  cookie: string | null;
}

async function apiCall(
  baseUrl: string,
  path: string,
  opts: { method?: string; cookie?: string | null; body?: unknown; skipCsrf?: boolean } = {}
): Promise<JsonResponse> {
  const method = opts.method || 'GET';
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && !opts.skipCsrf) headers['X-Requested-With'] = 'fetch';
  if (opts.cookie) headers['Cookie'] = opts.cookie;

  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  const rawSetCookie = resp.headers.get('set-cookie');
  const cookie = rawSetCookie ? rawSetCookie.split(';')[0] : null;
  const text = await resp.text();
  const body = text ? (JSON.parse(text) as Record<string, any>) : {};
  return { status: resp.status, body, cookie };
}

test(
  'PostgreSQL API end-to-end security, approval gate, transfers, and family sharing',
  { skip: !DATABASE_URL && 'DATABASE_URL not set; skipping PostgreSQL integration test' },
  async () => {
    const pool = createPool(DATABASE_URL);
    await runMigrations(pool);

    // Reset tables cleanly before test run
    await pool.query(
      'TRUNCATE entries, accounts, family_members, families, sessions, users RESTART IDENTITY CASCADE'
    );

    const app = createApp(pool);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Health check
      const health = await apiCall(baseUrl, '/api/health');
      assert.equal(health.status, 200);
      assert.equal(health.body.ok, true);

      // 2. CSRF protection blocks mutations without X-Requested-With header
      const csrfBlocked = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        skipCsrf: true,
        body: { email: 'csrf@test.eu', password: 'password123', displayName: 'CSRF' },
      });
      assert.equal(csrfBlocked.status, 403);

      // 3. First user becomes bootstrapped approved Admin
      const adminReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'admin@family.eu', password: 'password123', displayName: 'Alice Admin' },
      });
      assert.equal(adminReg.status, 201);
      assert.equal(adminReg.body.user.role, 'admin');
      assert.equal(adminReg.body.user.status, 'approved');
      assert.ok(adminReg.cookie);
      const adminCookie = adminReg.cookie;

      // 4. Second user starts as pending non-admin and is blocked from financial APIs
      const memberReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'bob@family.eu', password: 'password123', displayName: 'Bob Member' },
      });
      assert.equal(memberReg.status, 201);
      assert.equal(memberReg.body.user.role, 'user');
      assert.equal(memberReg.body.user.status, 'pending');
      const memberUid = memberReg.body.user.uid;
      const memberCookie = memberReg.cookie!;

      const pendingState = await apiCall(baseUrl, '/api/state', { cookie: memberCookie });
      assert.equal(pendingState.status, 403);

      const pendingCreate = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: memberCookie,
        body: { name: 'Blocked', category: 'bank', scope: 'personal', initialBalance: 100, visibleToFamily: false },
      });
      assert.equal(pendingCreate.status, 403);

      // 5. Admin approves Bob; Bob cannot call admin endpoints
      const approve = await apiCall(baseUrl, `/api/admin/users/${memberUid}`, {
        method: 'PATCH',
        cookie: adminCookie,
        body: { status: 'approved', role: 'user' },
      });
      assert.equal(approve.status, 200);
      assert.equal(approve.body.user.status, 'approved');

      const bobAdminAttempt = await apiCall(baseUrl, `/api/admin/users/${memberUid}`, {
        method: 'PATCH',
        cookie: memberCookie,
        body: { status: 'approved', role: 'admin' },
      });
      assert.equal(bobAdminAttempt.status, 403);

      // 6. Alice creates a Family workspace and Bob joins via invite code
      const famCreate = await apiCall(baseUrl, '/api/families', {
        method: 'POST',
        cookie: adminCookie,
        body: { name: 'Household' },
      });
      assert.equal(famCreate.status, 201);
      const inviteCode = famCreate.body.family.inviteCode as string;

      const famJoin = await apiCall(baseUrl, '/api/families/join', {
        method: 'POST',
        cookie: memberCookie,
        body: { inviteCode },
      });
      assert.equal(famJoin.status, 200);

      // 7. Alice creates a private personal account, a family-shared personal account, and a family account
      const privAcc = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: adminCookie,
        body: { name: 'Alice Private', category: 'bank', scope: 'personal', initialBalance: 1000, visibleToFamily: false },
      });
      assert.equal(privAcc.status, 201);

      const sharedAcc = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: adminCookie,
        body: { name: 'Alice Shared', category: 'savings', scope: 'personal', initialBalance: 500, visibleToFamily: true },
      });
      assert.equal(sharedAcc.status, 201);

      const famAcc = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: adminCookie,
        body: { name: 'Family Joint', category: 'bank', scope: 'family', initialBalance: 200, visibleToFamily: false },
      });
      assert.equal(famAcc.status, 201);

      // 8. Bob sees Family Joint + Alice Shared (view-only), never Alice Private, and cannot mutate Alice Shared
      const bobState = await apiCall(baseUrl, '/api/state', { cookie: memberCookie });
      assert.equal(bobState.status, 200);
      assert.equal(bobState.body.familyAccounts.length, 1);
      assert.equal(bobState.body.sharedPersonalAccounts.length, 1);
      assert.equal(bobState.body.sharedPersonalAccounts[0].name, 'Alice Shared');
      assert.equal(
        bobState.body.sharedPersonalAccounts.some((a: any) => a.name === 'Alice Private'),
        false
      );

      const bobMutateShared = await apiCall(baseUrl, `/api/accounts/${sharedAcc.body.account.id}`, {
        method: 'PATCH',
        cookie: memberCookie,
        body: { name: 'Hijacked' },
      });
      assert.equal(bobMutateShared.status, 403);

      // 9. Alice executes a Personal <-> Family transfer; Bob cannot edit or delete Alice's cross-workspace transfer leg
      const transfer = await apiCall(baseUrl, '/api/transfers', {
        method: 'POST',
        cookie: adminCookie,
        body: {
          fromAccountId: sharedAcc.body.account.id,
          toAccountId: famAcc.body.account.id,
          amount: 150,
          date: '2026-12-09',
          note: 'Monthly contribution',
        },
      });
      assert.equal(transfer.status, 201);

      const bobAfterTransfer = await apiCall(baseUrl, '/api/state', { cookie: memberCookie });
      assert.equal(bobAfterTransfer.body.familyAccounts[0].balance, 350);
      assert.equal(bobAfterTransfer.body.sharedPersonalAccounts[0].balance, 350);

      const famTransferEntry = bobAfterTransfer.body.familyEntries.find((e: any) => e.isTransfer);
      assert.ok(famTransferEntry);

      const bobDeleteCrossTransfer = await apiCall(baseUrl, `/api/entries/${famTransferEntry.id}`, {
        method: 'DELETE',
        cookie: memberCookie,
      });
      assert.equal(bobDeleteCrossTransfer.status, 403);

      // 10. Renaming an account immediately updates accountName on entries via SQL join
      const rename = await apiCall(baseUrl, `/api/accounts/${famAcc.body.account.id}`, {
        method: 'PATCH',
        cookie: adminCookie,
        body: { name: 'Family Main Vault' },
      });
      assert.equal(rename.status, 200);

      const stateAfterRename = await apiCall(baseUrl, '/api/state', { cookie: adminCookie });
      assert.equal(stateAfterRename.body.familyEntries[0].accountName, 'Family Main Vault');

      // 11. Set-balance reconciliation calculates exact gain/loss atomically
      const setBal = await apiCall(baseUrl, '/api/entries', {
        method: 'POST',
        cookie: adminCookie,
        body: {
          accountId: privAcc.body.account.id,
          type: 'deposit',
          amount: 1,
          targetBalance: 1250.75,
          date: '2026-12-09',
          note: 'Balance update',
        },
      });
      assert.equal(setBal.status, 201);
      assert.equal(setBal.body.nextBalance, 1250.75);
      assert.equal(setBal.body.signedDelta, 250.75);

      // 12. Alice leaves the family -> her shared personal account is automatically unshared and Bob remains sole member
      const aliceLeave = await apiCall(baseUrl, '/api/families/leave', {
        method: 'POST',
        cookie: adminCookie,
      });
      assert.equal(aliceLeave.status, 200);

      const bobAfterAliceLeaves = await apiCall(baseUrl, '/api/state', { cookie: memberCookie });
      assert.equal(bobAfterAliceLeaves.body.sharedPersonalAccounts.length, 0);
      assert.deepEqual(bobAfterAliceLeaves.body.family.memberIds, [memberUid]);
    } finally {
      server.close();
      await pool.end();
    }
  }
);

test(
  'User Panel profile/email/password updates, OAuth-only flow, session rotation, and account deletion invariants',
  { skip: !DATABASE_URL && 'DATABASE_URL not set; skipping PostgreSQL integration test' },
  async () => {
    const pool = createPool(DATABASE_URL);
    await runMigrations(pool);

    // Verify 002_user_account_deletion.sql is idempotent if re-executed directly
    const mig002Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'server/migrations/002_user_account_deletion.sql'),
      'utf8'
    );
    await pool.query(mig002Sql);

    await pool.query(
      'TRUNCATE entries, accounts, family_members, families, sessions, users RESTART IDENTITY CASCADE'
    );

    const app = createApp(pool);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 1. Tightened email validation on registration
      const badEmailReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'not-a-valid-email@nodot', password: 'password123', displayName: 'Invalid' },
      });
      assert.equal(badEmailReg.status, 400);

      // Register Alice (bootstrapped Admin) and Bob (pending -> approved)
      const aliceReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'alice@family.eu', password: 'password123', displayName: 'Alice Original' },
      });
      assert.equal(aliceReg.status, 201);
      assert.equal(aliceReg.body.user.hasPassword, true);
      assert.equal(aliceReg.body.user.hasGoogle, false);
      const aliceUid = aliceReg.body.user.uid as string;
      let aliceCookie = aliceReg.cookie!;

      const bobReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'bob@family.eu', password: 'bobpassword123', displayName: 'Bob Member' },
      });
      assert.equal(bobReg.status, 201);
      const bobUid = bobReg.body.user.uid as string;
      const bobCookie = bobReg.cookie!;

      const approveBob = await apiCall(baseUrl, `/api/admin/users/${bobUid}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'approved', role: 'user' },
      });
      assert.equal(approveBob.status, 200);

      // 2. CSRF & Auth checks on User Panel endpoints
      const csrfProfile = await apiCall(baseUrl, '/api/user/profile', {
        method: 'PATCH',
        cookie: aliceCookie,
        skipCsrf: true,
        body: { displayName: 'Blocked' },
      });
      assert.equal(csrfProfile.status, 403);

      const csrfDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: aliceCookie,
        skipCsrf: true,
      });
      assert.equal(csrfDelete.status, 403);

      const unauthProfile = await apiCall(baseUrl, '/api/user/profile', {
        method: 'PATCH',
        body: { displayName: 'No Cookie' },
      });
      assert.equal(unauthProfile.status, 401);

      const unauthDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
      });
      assert.equal(unauthDelete.status, 401);

      // 3. Setup family, accounts, and entries to verify live display name updates & deletion survival
      const famCreate = await apiCall(baseUrl, '/api/families', {
        method: 'POST',
        cookie: aliceCookie,
        body: { name: 'Beaumont Family' },
      });
      assert.equal(famCreate.status, 201);
      const inviteCode = famCreate.body.family.inviteCode as string;

      const bobJoin = await apiCall(baseUrl, '/api/families/join', {
        method: 'POST',
        cookie: bobCookie,
        body: { inviteCode },
      });
      assert.equal(bobJoin.status, 200);

      const alicePrivate = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: aliceCookie,
        body: { name: 'Alice Private', category: 'bank', scope: 'personal', initialBalance: 1000, visibleToFamily: false },
      });
      assert.equal(alicePrivate.status, 201);

      const aliceShared = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: aliceCookie,
        body: { name: 'Alice Shared', category: 'savings', scope: 'personal', initialBalance: 500, visibleToFamily: true },
      });
      assert.equal(aliceShared.status, 201);

      const famAcc = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: aliceCookie,
        body: { name: 'Family Vault', category: 'bank', scope: 'family', initialBalance: 200, visibleToFamily: false },
      });
      assert.equal(famAcc.status, 201);

      const famDeposit = await apiCall(baseUrl, '/api/entries', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          accountId: famAcc.body.account.id,
          type: 'deposit',
          amount: 50,
          date: '2026-12-09',
          note: 'Groceries refund',
        },
      });
      assert.equal(famDeposit.status, 201);

      // Cross-workspace transfer: Alice Shared (€500 -> €350) -> Family Vault (€250 -> €400)
      const crossTransfer = await apiCall(baseUrl, '/api/transfers', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          fromAccountId: aliceShared.body.account.id,
          toAccountId: famAcc.body.account.id,
          amount: 150,
          date: '2026-12-10',
          note: 'Monthly contribution',
        },
      });
      assert.equal(crossTransfer.status, 201);

      // 4. Display Name Update (PATCH /api/user/profile)
      const emptyName = await apiCall(baseUrl, '/api/user/profile', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { displayName: '   ' },
      });
      assert.equal(emptyName.status, 400);

      const longName = await apiCall(baseUrl, '/api/user/profile', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { displayName: 'A'.repeat(101) },
      });
      assert.equal(longName.status, 400);

      const nameUpdate = await apiCall(baseUrl, '/api/user/profile', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { displayName: 'Alice Beaumont' },
      });
      assert.equal(nameUpdate.status, 200);
      assert.equal(nameUpdate.body.user.displayName, 'Alice Beaumont');

      const meAfterName = await apiCall(baseUrl, '/api/auth/me', { cookie: aliceCookie });
      assert.equal(meAfterName.body.user.displayName, 'Alice Beaumont');

      const stateAfterName = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
      assert.ok(stateAfterName.body.family.memberNames.includes('Alice Beaumont'));
      assert.ok(
        stateAfterName.body.familyEntries.every(
          (e: Record<string, unknown>) => e.createdByName === 'Alice Beaumont'
        )
      );

      // 5. Email Update (PATCH /api/user/email) + Session Rotation + Case-Insensitive Uniqueness
      const aliceSecondLogin = await apiCall(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'alice@family.eu', password: 'password123' },
      });
      assert.equal(aliceSecondLogin.status, 200);
      const aliceStaleCookie = aliceSecondLogin.cookie!;

      const emailBadFormat = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { email: 'not-valid', currentPassword: 'password123' },
      });
      assert.equal(emailBadFormat.status, 400);

      const emailSame = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { email: 'ALICE@FAMILY.EU', currentPassword: 'password123' },
      });
      assert.equal(emailSame.status, 400);

      const emailMissingPw = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { email: 'alice.new@family.eu' },
      });
      assert.equal(emailMissingPw.status, 400);

      const emailWrongPw = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { email: 'alice.new@family.eu', currentPassword: 'wrongpassword' },
      });
      assert.equal(emailWrongPw.status, 400);

      const emailDup = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { email: 'BOB@FAMILY.EU', currentPassword: 'password123' },
      });
      assert.equal(emailDup.status, 409);

      const emailOk = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { email: 'Alice.New@Family.EU', currentPassword: 'password123' },
      });
      assert.equal(emailOk.status, 200);
      assert.equal(emailOk.body.user.email, 'alice.new@family.eu');
      assert.ok(emailOk.cookie);
      const alicePreEmailCookie = aliceCookie;
      aliceCookie = emailOk.cookie;

      // Old session cookies must be invalidated immediately
      const oldEmailSessionCheck = await apiCall(baseUrl, '/api/state', {
        cookie: alicePreEmailCookie,
      });
      assert.equal(oldEmailSessionCheck.status, 401);

      const staleEmailSessionCheck = await apiCall(baseUrl, '/api/state', {
        cookie: aliceStaleCookie,
      });
      assert.equal(staleEmailSessionCheck.status, 401);

      // Login works with new email, fails with old email
      const loginOldEmail = await apiCall(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'alice@family.eu', password: 'password123' },
      });
      assert.equal(loginOldEmail.status, 401);

      const loginNewEmail = await apiCall(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'alice.new@family.eu', password: 'password123' },
      });
      assert.equal(loginNewEmail.status, 200);
      const aliceOtherSession = loginNewEmail.cookie!;

      // 6. Password Update (PATCH /api/user/password) + Session Rotation
      const pwShort = await apiCall(baseUrl, '/api/user/password', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { currentPassword: 'password123', newPassword: 'short' },
      });
      assert.equal(pwShort.status, 400);

      const pwWrongCurrent = await apiCall(baseUrl, '/api/user/password', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { currentPassword: 'wrongpassword', newPassword: 'newpassword456' },
      });
      assert.equal(pwWrongCurrent.status, 400);

      const pwIdentical = await apiCall(baseUrl, '/api/user/password', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { currentPassword: 'password123', newPassword: 'password123' },
      });
      assert.equal(pwIdentical.status, 400);

      const pwOk = await apiCall(baseUrl, '/api/user/password', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { currentPassword: 'password123', newPassword: 'newpassword456' },
      });
      assert.equal(pwOk.status, 200);
      assert.equal(pwOk.body.ok, true);
      assert.equal(pwOk.body.user.hasPassword, true);
      assert.ok(pwOk.cookie);
      const alicePrePwCookie = aliceCookie;
      aliceCookie = pwOk.cookie;

      // Prior sessions invalidated
      assert.equal(
        (await apiCall(baseUrl, '/api/state', { cookie: alicePrePwCookie })).status,
        401
      );
      assert.equal(
        (await apiCall(baseUrl, '/api/state', { cookie: aliceOtherSession })).status,
        401
      );

      // Old password fails, new password succeeds
      assert.equal(
        (
          await apiCall(baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { email: 'alice.new@family.eu', password: 'password123' },
          })
        ).status,
        401
      );
      assert.equal(
        (
          await apiCall(baseUrl, '/api/auth/login', {
            method: 'POST',
            body: { email: 'alice.new@family.eu', password: 'newpassword456' },
          })
        ).status,
        200
      );

      // 7. Google OAuth-only user (password_hash = NULL, google_sub = 'g_123')
      const oauthUid = 'usr_oauth_test_1';
      await pool.query(
        `INSERT INTO users (uid, email, password_hash, google_sub, display_name, role, status)
         VALUES ($1, $2, NULL, $3, $4, 'user', 'approved')`,
        [oauthUid, 'oauth@family.eu', 'g_123', 'OAuth User']
      );
      const oauthRawToken = await createSession(pool, oauthUid);
      let oauthCookie = `${SESSION_COOKIE_NAME}=${oauthRawToken}`;

      const oauthMe = await apiCall(baseUrl, '/api/auth/me', { cookie: oauthCookie });
      assert.equal(oauthMe.status, 200);
      assert.equal(oauthMe.body.user.hasPassword, false);
      assert.equal(oauthMe.body.user.hasGoogle, true);

      // Update email without currentPassword
      const oauthEmailUpd = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: oauthCookie,
        body: { email: 'oauth.updated@family.eu' },
      });
      assert.equal(oauthEmailUpd.status, 200);
      assert.equal(oauthEmailUpd.body.user.email, 'oauth.updated@family.eu');
      assert.ok(oauthEmailUpd.cookie);
      oauthCookie = oauthEmailUpd.cookie;

      // Set initial password without currentPassword
      const oauthSetPw = await apiCall(baseUrl, '/api/user/password', {
        method: 'PATCH',
        cookie: oauthCookie,
        body: { newPassword: 'oauthpassword99' },
      });
      assert.equal(oauthSetPw.status, 200);
      assert.equal(oauthSetPw.body.user.hasPassword, true);
      assert.equal(oauthSetPw.body.user.hasGoogle, true);
      assert.ok(oauthSetPw.cookie);
      oauthCookie = oauthSetPw.cookie;

      // Now requires currentPassword for future changes
      const oauthEmailNeedsPw = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: oauthCookie,
        body: { email: 'oauth.third@family.eu' },
      });
      assert.equal(oauthEmailNeedsPw.status, 400);

      // OAuth user can now also sign in with email+password
      const oauthLogin = await apiCall(baseUrl, '/api/auth/login', {
        method: 'POST',
        body: { email: 'oauth.updated@family.eu', password: 'oauthpassword99' },
      });
      assert.equal(oauthLogin.status, 200);

      // Delete OAuth user (not in any family) -> clean removal
      const oauthDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: oauthCookie,
      });
      assert.equal(oauthDelete.status, 200);
      assert.equal(oauthDelete.body.ok, true);
      assert.equal(oauthDelete.body.deletedFamily, false);

      // 8. Sole-Admin Guard: Alice cannot delete herself while Bob exists and is not an approved admin
      const soleAdminBlocked = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: aliceCookie,
      });
      assert.equal(soleAdminBlocked.status, 409);

      // Promote Bob to approved Admin
      const promoteBob = await apiCall(baseUrl, `/api/admin/users/${bobUid}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'approved', role: 'admin' },
      });
      assert.equal(promoteBob.status, 200);

      // 9. Multi-Member Family Preservation when Alice (creator + cross-workspace transfer owner) deletes account
      const aliceDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: aliceCookie,
      });
      assert.equal(aliceDelete.status, 200);
      assert.equal(aliceDelete.body.ok, true);
      assert.equal(aliceDelete.body.deletedFamily, false);

      // Alice's session is invalidated
      const aliceMeAfterDelete = await apiCall(baseUrl, '/api/auth/me', { cookie: aliceCookie });
      assert.equal(aliceMeAfterDelete.status, 200);
      assert.equal(aliceMeAfterDelete.body.user, null);

      // Alice's user row & personal accounts are gone
      const aliceDbCheck = await pool.query('SELECT COUNT(*)::int AS cnt FROM users WHERE uid = $1', [
        aliceUid,
      ]);
      assert.equal(aliceDbCheck.rows[0].cnt, 0);
      const aliceAccCheck = await pool.query(
        'SELECT COUNT(*)::int AS cnt FROM accounts WHERE owner_id = $1',
        [aliceUid]
      );
      assert.equal(aliceAccCheck.rows[0].cnt, 0);

      // Bob's state shows family intact with exact €400 balance, 'Former Member' attribution, and editable surviving transfer leg
      const bobState = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobState.status, 200);
      assert.ok(bobState.body.family);
      assert.deepEqual(bobState.body.family.memberIds, [bobUid]);
      assert.equal(bobState.body.family.createdBy, bobUid);
      assert.equal(bobState.body.sharedPersonalAccounts.length, 0);
      assert.equal(bobState.body.familyAccounts.length, 1);
      assert.equal(bobState.body.familyAccounts[0].name, 'Family Vault');
      assert.equal(bobState.body.familyAccounts[0].balance, 400);
      assert.equal(bobState.body.familyAccounts[0].ownerId, bobUid);
      assert.equal(bobState.body.familyEntries.length, 3);
      assert.ok(
        bobState.body.familyEntries.every(
          (e: Record<string, unknown>) => e.createdByName === 'Former Member' && e.createdByUid === ''
        )
      );

      const survivingTransfer = bobState.body.familyEntries.find(
        (e: Record<string, unknown>) => e.isTransfer === true
      );
      assert.ok(survivingTransfer);
      assert.equal(survivingTransfer.amount, 150);
      assert.equal(survivingTransfer.counterpartyAccountId, '');
      assert.equal(survivingTransfer.counterpartyAccountName, 'Alice Shared');

      // Bob can now edit & delete the surviving cross-workspace transfer leg cleanly
      const bobEditTransfer = await apiCall(baseUrl, `/api/entries/${survivingTransfer.id}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { amount: 175, date: '2026-12-10', note: 'Adjusted contribution' },
      });
      assert.equal(bobEditTransfer.status, 200);

      const bobAfterEdit = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobAfterEdit.body.familyAccounts[0].balance, 425);

      const bobDeleteTransfer = await apiCall(baseUrl, `/api/entries/${survivingTransfer.id}`, {
        method: 'DELETE',
        cookie: bobCookie,
      });
      assert.equal(bobDeleteTransfer.status, 200);

      const bobAfterDeleteEntry = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobAfterDeleteEntry.body.familyAccounts[0].balance, 250);

      // 10. Previously-left family creator deletes account -> surviving family still preserved cleanly
      const claraReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'clara@family.eu', password: 'clarapassword123', displayName: 'Clara Creator' },
      });
      assert.equal(claraReg.status, 201);
      const claraUid = claraReg.body.user.uid as string;
      const claraCookie = claraReg.cookie!;

      const daveReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'dave@family.eu', password: 'davepassword123', displayName: 'Dave Stayer' },
      });
      assert.equal(daveReg.status, 201);
      const daveUid = daveReg.body.user.uid as string;
      const daveCookie = daveReg.cookie!;

      await apiCall(baseUrl, `/api/admin/users/${claraUid}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { status: 'approved', role: 'user' },
      });
      await apiCall(baseUrl, `/api/admin/users/${daveUid}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { status: 'approved', role: 'user' },
      });

      const fam2 = await apiCall(baseUrl, '/api/families', {
        method: 'POST',
        cookie: claraCookie,
        body: { name: 'Second Household' },
      });
      assert.equal(fam2.status, 201);
      const fam2Code = fam2.body.family.inviteCode as string;

      await apiCall(baseUrl, '/api/families/join', {
        method: 'POST',
        cookie: daveCookie,
        body: { inviteCode: fam2Code },
      });

      const fam2Acc = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: claraCookie,
        body: { name: 'Second Joint', category: 'cash', scope: 'family', initialBalance: 300, visibleToFamily: false },
      });
      assert.equal(fam2Acc.status, 201);

      // Clara leaves family first, then deletes her account later
      const claraLeave = await apiCall(baseUrl, '/api/families/leave', {
        method: 'POST',
        cookie: claraCookie,
      });
      assert.equal(claraLeave.status, 200);

      const claraDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: claraCookie,
      });
      assert.equal(claraDelete.status, 200);
      assert.equal(claraDelete.body.deletedFamily, false);

      const daveState = await apiCall(baseUrl, '/api/state', { cookie: daveCookie });
      assert.equal(daveState.status, 200);
      assert.equal(daveState.body.family.createdBy, daveUid);
      assert.equal(daveState.body.familyAccounts.length, 1);
      assert.equal(daveState.body.familyAccounts[0].balance, 300);
      assert.equal(daveState.body.familyAccounts[0].ownerId, daveUid);
      assert.equal(daveState.body.familyEntries[0].createdByName, 'Former Member');

      // Dave (sole member of Second Household) deletes his account -> Second Household cascades cleanly
      const daveDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: daveCookie,
      });
      assert.equal(daveDelete.status, 200);
      assert.equal(daveDelete.body.deletedFamily, true);

      // 11. Sole-member family deletion with visible_to_family = TRUE personal account (Bob is also sole remaining user in DB)
      const bobSharedPersonal = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: bobCookie,
        body: { name: 'Bob Shared Personal', category: 'savings', scope: 'personal', initialBalance: 750, visibleToFamily: true },
      });
      assert.equal(bobSharedPersonal.status, 201);

      const bobDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: bobCookie,
      });
      assert.equal(bobDelete.status, 200);
      assert.equal(bobDelete.body.ok, true);
      assert.equal(bobDelete.body.deletedFamily, true);

      // Verify all tables now have 0 rows
      const tableCounts = await pool.query<{
        users: number;
        sessions: number;
        families: number;
        family_members: number;
        accounts: number;
        entries: number;
      }>(`
        SELECT
          (SELECT COUNT(*)::int FROM users) AS users,
          (SELECT COUNT(*)::int FROM sessions) AS sessions,
          (SELECT COUNT(*)::int FROM families) AS families,
          (SELECT COUNT(*)::int FROM family_members) AS family_members,
          (SELECT COUNT(*)::int FROM accounts) AS accounts,
          (SELECT COUNT(*)::int FROM entries) AS entries
      `);
      assert.deepEqual(tableCounts.rows[0], {
        users: 0,
        sessions: 0,
        families: 0,
        family_members: 0,
        accounts: 0,
        entries: 0,
      });

      // 12. Clean re-bootstrap: next registered user becomes approved Admin
      const freshAdmin = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'fresh@family.eu', password: 'freshpassword123', displayName: 'Fresh Admin' },
      });
      assert.equal(freshAdmin.status, 201);
      assert.equal(freshAdmin.body.user.role, 'admin');
      assert.equal(freshAdmin.body.user.status, 'approved');
      assert.equal(freshAdmin.body.user.hasPassword, true);
      assert.equal(freshAdmin.body.user.hasGoogle, false);
    } finally {
      server.close();
      await pool.end();
    }
  }
);

test(
  'Guest data sync: security gates, transfer integrity, additive merge, idempotency, validation & deletion cascade',
  { skip: !DATABASE_URL && 'DATABASE_URL not set; skipping PostgreSQL integration test' },
  async () => {
    const pool = createPool(DATABASE_URL);
    await runMigrations(pool);

    // Verify 003_guest_sync_idempotency.sql is idempotent if re-executed directly
    const mig003Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'server/migrations/003_guest_sync_idempotency.sql'),
      'utf8'
    );
    await pool.query(mig003Sql);

    await pool.query(
      'TRUNCATE guest_sync_batches, entries, accounts, family_members, families, sessions, users RESTART IDENTITY CASCADE'
    );

    const app = createApp(pool);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Register Alice (auto-approved Admin), Bob (pending), and Eve (rejected)
      const aliceReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'alice.sync@family.eu', password: 'password123', displayName: 'Alice Sync' },
      });
      assert.equal(aliceReg.status, 201);
      const aliceUid = aliceReg.body.user.uid as string;
      const aliceCookie = aliceReg.cookie!;

      const bobReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'bob.sync@family.eu', password: 'password123', displayName: 'Bob Pending' },
      });
      assert.equal(bobReg.status, 201);
      const bobUid = bobReg.body.user.uid as string;
      const bobCookie = bobReg.cookie!;

      const eveReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'eve.sync@family.eu', password: 'password123', displayName: 'Eve Rejected' },
      });
      assert.equal(eveReg.status, 201);
      const eveUid = eveReg.body.user.uid as string;
      const eveCookie = eveReg.cookie!;

      const rejectEve = await apiCall(baseUrl, `/api/admin/users/${eveUid}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'rejected', role: 'user' },
      });
      assert.equal(rejectEve.status, 200);

      const minimalValidPayload = {
        syncId: 'sync-gate-test-0001',
        accounts: [
          {
            clientId: 'cli-acc-gate-1',
            name: 'Gate Bank',
            category: 'bank',
            balance: 100,
          },
        ],
        entries: [
          {
            clientId: 'cli-ent-gate-1',
            accountClientId: 'cli-acc-gate-1',
            type: 'deposit',
            amount: 100,
            date: '2026-12-01',
            note: 'Opening account balance',
            isTransfer: false,
            transferGroupClientId: '',
            counterpartyAccountClientId: '',
            counterpartyAccountName: '',
          },
        ],
      };

      // 1. Security Gates: 401 unauthenticated, 403 missing CSRF, 403 pending, 403 rejected
      const unauthSync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        body: minimalValidPayload,
      });
      assert.equal(unauthSync.status, 401);

      const csrfSync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: aliceCookie,
        skipCsrf: true,
        body: minimalValidPayload,
      });
      assert.equal(csrfSync.status, 403);

      const pendingSync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: minimalValidPayload,
      });
      assert.equal(pendingSync.status, 403);

      const rejectedSync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: eveCookie,
        body: minimalValidPayload,
      });
      assert.equal(rejectedSync.status, 403);

      // Zero rows inserted by blocked requests
      const blockedCounts = await pool.query<{ accs: number; ents: number; batches: number }>(`
        SELECT
          (SELECT COUNT(*)::int FROM accounts) AS accs,
          (SELECT COUNT(*)::int FROM entries) AS ents,
          (SELECT COUNT(*)::int FROM guest_sync_batches) AS batches
      `);
      assert.deepEqual(blockedCounts.rows[0], { accs: 0, ents: 0, batches: 0 });

      // Body size limit check: >100kb rejected on standard route, >2MiB rejected on /api/sync/guest-data
      const oversizedNormal = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: aliceCookie,
        body: { name: 'X'.repeat(110 * 1024), category: 'bank', scope: 'personal', initialBalance: 0 },
      });
      assert.equal(oversizedNormal.status, 413);
      assert.equal(oversizedNormal.body.error, 'Request payload exceeds the maximum permitted size.');

      const oversizedSync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: aliceCookie,
        body: { syncId: 'sync-too-big-0001', accounts: [], entries: [], pad: 'A'.repeat(2_200_000) },
      });
      assert.equal(oversizedSync.status, 413);
      assert.equal(oversizedSync.body.error, 'Request payload exceeds the maximum permitted size.');

      // 2. Happy Path, Ownership Enforcement & Transfer Integrity (paired + orphaned leg)
      // Bank: +500.25 deposit - 45.10 withdrawal - 120.00 transfer_out + 30.00 orphaned transfer_in = 365.15
      // Cash: +120.00 transfer_in - 20.00 withdrawal = 100.00
      const happySyncPayload = {
        syncId: '550e8400-e29b-41d4-a716-446655440000',
        accounts: [
          {
            clientId: '11111111-1111-4111-8111-111111111111',
            name: 'BNP Paribas',
            category: 'bank',
            balance: 365.15,
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-05T14:20:00.000Z',
            // Forged fields that server MUST ignore
            scope: 'family',
            ownerId: bobUid,
            familyId: 'fam_forged',
            visibleToFamily: true,
            sharedFamilyId: 'fam_forged',
          },
          {
            clientId: '22222222-2222-4222-8222-222222222222',
            name: 'Pocket Cash',
            category: 'cash',
            balance: 100,
            createdAt: '2026-12-02T09:00:00.000Z',
            updatedAt: '2026-12-05T15:00:00.000Z',
          },
        ],
        entries: [
          {
            clientId: 'ent-cli-1',
            accountClientId: '11111111-1111-4111-8111-111111111111',
            type: 'deposit',
            amount: 500.25,
            date: '2026-12-01',
            note: 'Opening account balance',
            isTransfer: false,
            transferGroupClientId: '',
            counterpartyAccountClientId: '',
            counterpartyAccountName: '',
            createdAt: '2026-12-01T10:00:00.000Z',
            updatedAt: '2026-12-01T10:00:00.000Z',
          },
          {
            clientId: 'ent-cli-2',
            accountClientId: '11111111-1111-4111-8111-111111111111',
            type: 'withdrawal',
            amount: 45.1,
            date: '2026-12-02',
            note: 'Groceries',
            isTransfer: false,
            transferGroupClientId: '',
            counterpartyAccountClientId: '',
            counterpartyAccountName: '',
          },
          {
            clientId: 'ent-cli-3',
            accountClientId: '11111111-1111-4111-8111-111111111111',
            type: 'transfer_out',
            amount: 120,
            date: '2026-12-03',
            note: 'ATM withdrawal',
            isTransfer: true,
            transferGroupClientId: 'trf-cli-paired-1',
            counterpartyAccountClientId: '22222222-2222-4222-8222-222222222222',
            counterpartyAccountName: 'Pocket Cash',
          },
          {
            clientId: 'ent-cli-4',
            accountClientId: '22222222-2222-4222-8222-222222222222',
            type: 'transfer_in',
            amount: 120,
            date: '2026-12-03',
            note: 'ATM withdrawal',
            isTransfer: true,
            transferGroupClientId: 'trf-cli-paired-1',
            counterpartyAccountClientId: '11111111-1111-4111-8111-111111111111',
            counterpartyAccountName: 'BNP Paribas',
          },
          {
            clientId: 'ent-cli-5',
            accountClientId: '22222222-2222-4222-8222-222222222222',
            type: 'withdrawal',
            amount: 20,
            date: '2026-12-04',
            note: 'Coffee & bakery',
            isTransfer: false,
            transferGroupClientId: '',
            counterpartyAccountClientId: '',
            counterpartyAccountName: '',
          },
          {
            clientId: 'ent-cli-6',
            accountClientId: '11111111-1111-4111-8111-111111111111',
            type: 'transfer_in',
            amount: 30,
            date: '2026-12-05',
            note: 'Transfer from Deleted Wallet',
            isTransfer: true,
            transferGroupClientId: 'trf-cli-orphan-1',
            counterpartyAccountClientId: '',
            counterpartyAccountName: 'Deleted Wallet',
          },
        ],
      };

      const happySync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: aliceCookie,
        body: happySyncPayload,
      });
      assert.equal(happySync.status, 200);
      assert.equal(happySync.body.ok, true);
      assert.equal(happySync.body.alreadySynced, false);
      assert.equal(happySync.body.accountsImported, 2);
      assert.equal(happySync.body.entriesImported, 6);
      const bankServerId = happySync.body.accountIdMap['11111111-1111-4111-8111-111111111111'] as string;
      const cashServerId = happySync.body.accountIdMap['22222222-2222-4222-8222-222222222222'] as string;
      assert.ok(bankServerId.startsWith('acc_'));
      assert.ok(cashServerId.startsWith('acc_'));

      const stateAfterHappy = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
      assert.equal(stateAfterHappy.status, 200);
      assert.equal(stateAfterHappy.body.personalAccounts.length, 2);
      assert.equal(stateAfterHappy.body.personalEntries.length, 6);

      const importedBank = stateAfterHappy.body.personalAccounts.find((a: any) => a.id === bankServerId);
      const importedCash = stateAfterHappy.body.personalAccounts.find((a: any) => a.id === cashServerId);
      assert.ok(importedBank && importedCash);
      assert.equal(importedBank.balance, 365.15);
      assert.equal(importedBank.scope, 'personal');
      assert.equal(importedBank.ownerId, aliceUid);
      assert.equal(importedBank.familyId, '');
      assert.equal(importedBank.visibleToFamily, false);
      assert.equal(importedBank.sharedFamilyId, '');
      assert.equal(importedBank.createdAt, '2026-12-01T10:00:00.000Z');
      assert.equal(importedCash.balance, 100);

      const pairedOut = stateAfterHappy.body.personalEntries.find(
        (e: any) => e.isTransfer && e.type === 'transfer_out'
      );
      const pairedIn = stateAfterHappy.body.personalEntries.find(
        (e: any) => e.isTransfer && e.type === 'transfer_in' && e.accountId === cashServerId
      );
      const orphanedLeg = stateAfterHappy.body.personalEntries.find(
        (e: any) => e.isTransfer && e.type === 'transfer_in' && e.accountId === bankServerId
      );
      assert.ok(pairedOut && pairedIn && orphanedLeg);
      assert.ok(pairedOut.transferGroupId.startsWith('trf_'));
      assert.equal(pairedOut.transferGroupId, pairedIn.transferGroupId);
      assert.equal(pairedOut.counterpartyAccountId, cashServerId);
      assert.equal(pairedIn.counterpartyAccountId, bankServerId);
      assert.equal(orphanedLeg.counterpartyAccountId, '');
      assert.equal(orphanedLeg.counterpartyAccountName, 'Deleted Wallet');
      assert.ok(orphanedLeg.transferGroupId.startsWith('trf_'));
      assert.notEqual(orphanedLeg.transferGroupId, pairedOut.transferGroupId);

      // Editing imported paired transfer adjusts BOTH imported accounts atomically (120 -> 150)
      const editImportedTransfer = await apiCall(baseUrl, `/api/entries/${pairedOut.id}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { amount: 150, date: '2026-12-03', note: 'ATM withdrawal adjusted' },
      });
      assert.equal(editImportedTransfer.status, 200);

      const stateAfterTransferEdit = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
      const bankAfterEdit = stateAfterTransferEdit.body.personalAccounts.find(
        (a: any) => a.id === bankServerId
      );
      const cashAfterEdit = stateAfterTransferEdit.body.personalAccounts.find(
        (a: any) => a.id === cashServerId
      );
      assert.equal(bankAfterEdit.balance, 335.15);
      assert.equal(cashAfterEdit.balance, 130);

      // Deleting imported paired transfer removes BOTH legs and reverses both balances atomically
      const deleteImportedTransfer = await apiCall(baseUrl, `/api/entries/${pairedOut.id}`, {
        method: 'DELETE',
        cookie: aliceCookie,
      });
      assert.equal(deleteImportedTransfer.status, 200);

      const stateAfterTransferDelete = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
      assert.equal(stateAfterTransferDelete.body.personalEntries.length, 4);
      const bankAfterDel = stateAfterTransferDelete.body.personalAccounts.find(
        (a: any) => a.id === bankServerId
      );
      const cashAfterDel = stateAfterTransferDelete.body.personalAccounts.find(
        (a: any) => a.id === cashServerId
      );
      assert.equal(bankAfterDel.balance, 485.15);
      assert.equal(cashAfterDel.balance, -20);

      // 3. Idempotency: Sequential retry returns alreadySynced: true with identical accountIdMap & zero duplicates
      const retrySync = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: aliceCookie,
        body: happySyncPayload,
      });
      assert.equal(retrySync.status, 200);
      assert.equal(retrySync.body.ok, true);
      assert.equal(retrySync.body.alreadySynced, true);
      assert.equal(retrySync.body.accountsImported, 2);
      assert.equal(retrySync.body.entriesImported, 6);
      assert.deepEqual(retrySync.body.accountIdMap, happySync.body.accountIdMap);

      const stateAfterRetry = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
      assert.equal(stateAfterRetry.body.personalAccounts.length, 2);
      assert.equal(stateAfterRetry.body.personalEntries.length, 4);

      // 4. Approve Bob, create pre-existing server account, then verify additive merge + concurrent idempotency
      const approveBob = await apiCall(baseUrl, `/api/admin/users/${bobUid}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'approved', role: 'user' },
      });
      assert.equal(approveBob.status, 200);

      const bobPreExisting = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          name: 'Main Bank',
          category: 'bank',
          scope: 'personal',
          initialBalance: 1000,
          visibleToFamily: false,
        },
      });
      assert.equal(bobPreExisting.status, 201);

      const bobAdditivePayload = {
        syncId: 'sync-bob-additive-001',
        accounts: [
          { clientId: 'bob-cli-1', name: 'Main Bank', category: 'bank', balance: 250 },
          { clientId: 'bob-cli-2', name: 'Cash', category: 'cash', balance: 50 },
        ],
        entries: [
          {
            clientId: 'bob-ent-1',
            accountClientId: 'bob-cli-1',
            type: 'deposit',
            amount: 250,
            date: '2026-12-06',
            note: 'Opening account balance',
            isTransfer: false,
            transferGroupClientId: '',
            counterpartyAccountClientId: '',
            counterpartyAccountName: '',
          },
          {
            clientId: 'bob-ent-2',
            accountClientId: 'bob-cli-2',
            type: 'deposit',
            amount: 50,
            date: '2026-12-06',
            note: 'Opening account balance',
            isTransfer: false,
            transferGroupClientId: '',
            counterpartyAccountClientId: '',
            counterpartyAccountName: '',
          },
        ],
      };

      // Concurrent double-submit via Promise.all with same syncId -> exactly 1 import, 1 alreadySynced
      const [concurrentA, concurrentB] = await Promise.all([
        apiCall(baseUrl, '/api/sync/guest-data', {
          method: 'POST',
          cookie: bobCookie,
          body: bobAdditivePayload,
        }),
        apiCall(baseUrl, '/api/sync/guest-data', {
          method: 'POST',
          cookie: bobCookie,
          body: bobAdditivePayload,
        }),
      ]);
      assert.equal(concurrentA.status, 200);
      assert.equal(concurrentB.status, 200);
      const flags = [concurrentA.body.alreadySynced, concurrentB.body.alreadySynced].sort();
      assert.deepEqual(flags, [false, true]);
      assert.deepEqual(concurrentA.body.accountIdMap, concurrentB.body.accountIdMap);

      const bobStateAfterMerge = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobStateAfterMerge.status, 200);
      assert.equal(bobStateAfterMerge.body.personalAccounts.length, 3);
      const bobTotal = bobStateAfterMerge.body.personalAccounts.reduce(
        (sum: number, acc: any) => sum + acc.balance,
        0
      );
      assert.equal(bobTotal, 1300);

      // 5. Validation, Tampering & Atomic Rollback (zero rows inserted for any failure)
      const countBeforeInvalid = await pool.query<{ accs: number; ents: number; batches: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM accounts WHERE owner_id = $1) AS accs,
           (SELECT COUNT(*)::int FROM entries WHERE owner_id = $1) AS ents,
           (SELECT COUNT(*)::int FROM guest_sync_batches WHERE user_id = $1) AS batches`,
        [bobUid]
      );

      // 5a. Balance mismatch
      const mismatchResp = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-invalid-balance-01',
          accounts: [{ clientId: 'inv-acc-1', name: 'Tampered', category: 'bank', balance: 999 }],
          entries: [
            {
              clientId: 'inv-ent-1',
              accountClientId: 'inv-acc-1',
              type: 'deposit',
              amount: 100,
              date: '2026-12-07',
              note: 'Mismatch',
              isTransfer: false,
              transferGroupClientId: '',
              counterpartyAccountClientId: '',
              counterpartyAccountName: '',
            },
          ],
        },
      });
      assert.equal(mismatchResp.status, 400);

      // 5b. Malformed transfer pair: mismatched amounts
      const badTransferAmount = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-invalid-trf-amt-01',
          accounts: [
            { clientId: 't-a1', name: 'A1', category: 'bank', balance: -50 },
            { clientId: 't-a2', name: 'A2', category: 'cash', balance: 60 },
          ],
          entries: [
            {
              clientId: 't-e1',
              accountClientId: 't-a1',
              type: 'transfer_out',
              amount: 50,
              date: '2026-12-07',
              note: 'Out',
              isTransfer: true,
              transferGroupClientId: 'trf-bad-1',
              counterpartyAccountClientId: 't-a2',
              counterpartyAccountName: 'A2',
            },
            {
              clientId: 't-e2',
              accountClientId: 't-a2',
              type: 'transfer_in',
              amount: 60,
              date: '2026-12-07',
              note: 'In',
              isTransfer: true,
              transferGroupClientId: 'trf-bad-1',
              counterpartyAccountClientId: 't-a1',
              counterpartyAccountName: 'A1',
            },
          ],
        },
      });
      assert.equal(badTransferAmount.status, 400);

      // 5c. Malformed transfer pair: duplicate transfer_out
      const dupTransferOut = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-invalid-trf-dup-01',
          accounts: [
            { clientId: 't-b1', name: 'B1', category: 'bank', balance: -50 },
            { clientId: 't-b2', name: 'B2', category: 'cash', balance: -50 },
          ],
          entries: [
            {
              clientId: 't-be1',
              accountClientId: 't-b1',
              type: 'transfer_out',
              amount: 50,
              date: '2026-12-07',
              note: 'Out 1',
              isTransfer: true,
              transferGroupClientId: 'trf-bad-2',
              counterpartyAccountClientId: 't-b2',
              counterpartyAccountName: 'B2',
            },
            {
              clientId: 't-be2',
              accountClientId: 't-b2',
              type: 'transfer_out',
              amount: 50,
              date: '2026-12-07',
              note: 'Out 2',
              isTransfer: true,
              transferGroupClientId: 'trf-bad-2',
              counterpartyAccountClientId: 't-b1',
              counterpartyAccountName: 'B1',
            },
          ],
        },
      });
      assert.equal(dupTransferOut.status, 400);

      // 5d. Self-transfer
      const selfTransfer = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-invalid-trf-self-1',
          accounts: [{ clientId: 't-s1', name: 'S1', category: 'bank', balance: 0 }],
          entries: [
            {
              clientId: 't-se1',
              accountClientId: 't-s1',
              type: 'transfer_out',
              amount: 50,
              date: '2026-12-07',
              note: 'Self out',
              isTransfer: true,
              transferGroupClientId: 'trf-bad-3',
              counterpartyAccountClientId: 't-s1',
              counterpartyAccountName: 'S1',
            },
            {
              clientId: 't-se2',
              accountClientId: 't-s1',
              type: 'transfer_in',
              amount: 50,
              date: '2026-12-07',
              note: 'Self in',
              isTransfer: true,
              transferGroupClientId: 'trf-bad-3',
              counterpartyAccountClientId: 't-s1',
              counterpartyAccountName: 'S1',
            },
          ],
        },
      });
      assert.equal(selfTransfer.status, 400);

      // 5e. Entry referencing nonexistent accountClientId
      const orphanEntry = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-invalid-orphan-01',
          accounts: [{ clientId: 'o-a1', name: 'Valid', category: 'bank', balance: 0 }],
          entries: [
            {
              clientId: 'o-e1',
              accountClientId: 'missing-acc-id',
              type: 'deposit',
              amount: 10,
              date: '2026-12-07',
              note: 'Orphan',
              isTransfer: false,
              transferGroupClientId: '',
              counterpartyAccountClientId: '',
              counterpartyAccountName: '',
            },
          ],
        },
      });
      assert.equal(orphanEntry.status, 400);

      // 5f. Batch exceeding SYNC_MAX_ACCOUNTS (101 accounts)
      const tooManyAccounts = Array.from({ length: 101 }, (_, i) => ({
        clientId: `cap-acc-${i}`,
        name: `Account ${i}`,
        category: 'bank',
        balance: 0,
      }));
      const capExceeded = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-invalid-cap-0001',
          accounts: tooManyAccounts,
          entries: [],
        },
      });
      assert.equal(capExceeded.status, 400);

      // 5g. Empty batch -> 200 no-op, zero guest_sync_batches rows created
      const emptyBatch = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: bobCookie,
        body: {
          syncId: 'sync-empty-noop-0001',
          accounts: [],
          entries: [],
        },
      });
      assert.equal(emptyBatch.status, 200);
      assert.deepEqual(emptyBatch.body, {
        ok: true,
        alreadySynced: false,
        accountsImported: 0,
        entriesImported: 0,
        subscriptionsImported: 0,
        accountIdMap: {},
      });

      const countAfterInvalid = await pool.query<{ accs: number; ents: number; batches: number }>(
        `SELECT
           (SELECT COUNT(*)::int FROM accounts WHERE owner_id = $1) AS accs,
           (SELECT COUNT(*)::int FROM entries WHERE owner_id = $1) AS ents,
           (SELECT COUNT(*)::int FROM guest_sync_batches WHERE user_id = $1) AS batches`,
        [bobUid]
      );
      assert.deepEqual(countAfterInvalid.rows[0], countBeforeInvalid.rows[0]);

      // 6. Account Deletion Cascade: DELETE /api/user removes guest_sync_batches for that user
      const bobBatchBefore = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM guest_sync_batches WHERE user_id = $1',
        [bobUid]
      );
      assert.equal(bobBatchBefore.rows[0].cnt, 1);

      const bobDelete = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: bobCookie,
      });
      assert.equal(bobDelete.status, 200);
      assert.equal(bobDelete.body.ok, true);

      const bobBatchAfter = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM guest_sync_batches WHERE user_id = $1',
        [bobUid]
      );
      assert.equal(bobBatchAfter.rows[0].cnt, 0);

      // Alice's sync batch remains unaffected
      const aliceBatchAfter = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM guest_sync_batches WHERE user_id = $1',
        [aliceUid]
      );
      assert.equal(aliceBatchAfter.rows[0].cnt, 1);
    } finally {
      server.close();
      await pool.end();
    }
  }
);

test(
  'Display currency preference: migration 004 idempotency, registration defaults, PATCH /api/user/preferences & isolation',
  { skip: !DATABASE_URL && 'DATABASE_URL not set; skipping PostgreSQL integration test' },
  async () => {
    const pool = createPool(DATABASE_URL);
    await runMigrations(pool);

    // 1. Verify 004_user_currency_preference.sql is idempotent if re-executed directly
    const mig004Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'server/migrations/004_user_currency_preference.sql'),
      'utf8'
    );
    await pool.query(mig004Sql);

    await pool.query(
      'TRUNCATE guest_sync_batches, entries, accounts, family_members, families, sessions, users RESTART IDENTITY CASCADE'
    );

    const app = createApp(pool);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 2. Newly registered user without currencySymbol defaults to '€' across register, /api/auth/me, and /api/state
      const aliceReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'alice.curr@example.com', password: 'password123', displayName: 'Alice' },
      });
      assert.equal(aliceReg.status, 201);
      assert.equal(aliceReg.body.user.currencySymbol, '€');
      const aliceUid = aliceReg.body.user.uid as string;
      const aliceCookie = aliceReg.cookie!;

      const aliceMeDefault = await apiCall(baseUrl, '/api/auth/me', { cookie: aliceCookie });
      assert.equal(aliceMeDefault.status, 200);
      assert.equal(aliceMeDefault.body.user.currencySymbol, '€');

      const aliceStateDefault = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
      assert.equal(aliceStateDefault.status, 200);
      assert.equal(aliceStateDefault.body.profile.currencySymbol, '€');

      // 3. Registration with optional currencySymbol: '$' persists '$'; invalid '123' returns 400
      const bobReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          email: 'bob.curr@example.com',
          password: 'password123',
          displayName: 'Bob',
          currencySymbol: '$',
        },
      });
      assert.equal(bobReg.status, 201);
      assert.equal(bobReg.body.user.currencySymbol, '$');
      const bobUid = bobReg.body.user.uid as string;
      const bobCookie = bobReg.cookie!;

      const bobMe = await apiCall(baseUrl, '/api/auth/me', { cookie: bobCookie });
      assert.equal(bobMe.status, 200);
      assert.equal(bobMe.body.user.currencySymbol, '$');

      const approveBob = await apiCall(baseUrl, `/api/admin/users/${bobUid}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'approved', role: 'user' },
      });
      assert.equal(approveBob.status, 200);
      assert.equal(approveBob.body.user.currencySymbol, '$');

      const bobState = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobState.status, 200);
      assert.equal(bobState.body.profile.currencySymbol, '$');

      const invalidReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          email: 'invalid.curr@example.com',
          password: 'password123',
          displayName: 'Invalid Currency',
          currencySymbol: '123',
        },
      });
      assert.equal(invalidReg.status, 400);
      assert.match(String(invalidReg.body.error), /Currency symbol/i);

      const invalidUserCount = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM users WHERE email = $1',
        ['invalid.curr@example.com']
      );
      assert.equal(invalidUserCount.rows[0].cnt, 0);

      // 4. PATCH /api/user/preferences: 401 unauthenticated, 403 missing CSRF
      const unauthPref = await apiCall(baseUrl, '/api/user/preferences', {
        method: 'PATCH',
        body: { currencySymbol: '$' },
      });
      assert.equal(unauthPref.status, 401);

      const csrfPref = await apiCall(baseUrl, '/api/user/preferences', {
        method: 'PATCH',
        cookie: aliceCookie,
        skipCsrf: true,
        body: { currencySymbol: '$' },
      });
      assert.equal(csrfPref.status, 403);

      // 5. Valid preset & custom symbol updates persist across /api/auth/me and /api/state without rotating session
      for (const symbol of ['$', 'CHF', '₪']) {
        const updated = await apiCall(baseUrl, '/api/user/preferences', {
          method: 'PATCH',
          cookie: aliceCookie,
          body: { currencySymbol: symbol },
        });
        assert.equal(updated.status, 200);
        assert.equal(updated.body.user.currencySymbol, symbol);
        assert.equal(updated.cookie, null);

        const meAfter = await apiCall(baseUrl, '/api/auth/me', { cookie: aliceCookie });
        assert.equal(meAfter.status, 200);
        assert.equal(meAfter.body.user.currencySymbol, symbol);

        const stateAfter = await apiCall(baseUrl, '/api/state', { cookie: aliceCookie });
        assert.equal(stateAfter.status, 200);
        assert.equal(stateAfter.body.profile.currencySymbol, symbol);
      }

      // 6. Invalid symbols return 400 without mutating DB state
      const invalidSymbols: unknown[] = [
        '',
        '   ',
        '$ $',
        'ABCDEF',
        '123',
        '<script>',
        '+$',
        '-$',
        '\\$',
        123,
        null,
      ];
      for (const badSymbol of invalidSymbols) {
        const res = await apiCall(baseUrl, '/api/user/preferences', {
          method: 'PATCH',
          cookie: aliceCookie,
          body: { currencySymbol: badSymbol },
        });
        assert.equal(res.status, 400, `Expected 400 for invalid symbol: ${JSON.stringify(badSymbol)}`);
        assert.match(String(res.body.error), /Currency symbol/i);
      }

      const aliceDbRow = await pool.query<{ currency_symbol: string }>(
        'SELECT currency_symbol FROM users WHERE uid = $1',
        [aliceUid]
      );
      assert.equal(aliceDbRow.rows[0].currency_symbol, '₪');

      const aliceMeUnchanged = await apiCall(baseUrl, '/api/auth/me', { cookie: aliceCookie });
      assert.equal(aliceMeUnchanged.status, 200);
      assert.equal(aliceMeUnchanged.body.user.currencySymbol, '₪');

      // 7. User isolation: updating Alice's currency does not change Bob's currency
      const aliceToPound = await apiCall(baseUrl, '/api/user/preferences', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { currencySymbol: '£' },
      });
      assert.equal(aliceToPound.status, 200);
      assert.equal(aliceToPound.body.user.currencySymbol, '£');

      const bobMeAfterAlice = await apiCall(baseUrl, '/api/auth/me', { cookie: bobCookie });
      assert.equal(bobMeAfterAlice.status, 200);
      assert.equal(bobMeAfterAlice.body.user.currencySymbol, '$');

      const bobStateAfterAlice = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobStateAfterAlice.status, 200);
      assert.equal(bobStateAfterAlice.body.profile.currencySymbol, '$');

      // 8. Verify currency-agnostic amount error messages (no leftover "EUR" or "€0.00")
      const accRes = await apiCall(baseUrl, '/api/accounts', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          name: 'Checking',
          category: 'bank',
          scope: 'personal',
          initialBalance: 100,
          visibleToFamily: false,
        },
      });
      assert.equal(accRes.status, 201);
      const accId = accRes.body.account.id as string;

      const zeroEntry = await apiCall(baseUrl, '/api/entries', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          accountId: accId,
          type: 'deposit',
          amount: 0,
          date: '2026-12-12',
          note: 'Zero test',
        },
      });
      assert.equal(zeroEntry.status, 400);
      assert.equal(zeroEntry.body.error, 'Amount must be greater than 0.');
      assert.doesNotMatch(String(zeroEntry.body.error), /EUR|€0\.00/);
    } finally {
      server.close();
      await pool.end();
    }
  }
);

test(
  'Google OAuth 2.0: providers, PKCE S256, sign-up, login, linking, conflict & error handling',
  { skip: !DATABASE_URL && 'DATABASE_URL not set; skipping PostgreSQL integration test' },
  async () => {
    const prevEnv = {
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      APP_URL: process.env.APP_URL,
      COOKIE_SECURE: process.env.COOKIE_SECURE,
    };

    const restoreEnvKey = (key: keyof typeof prevEnv) => {
      if (prevEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prevEnv[key];
      }
    };

    const pool = createPool(DATABASE_URL);
    await runMigrations(pool);
    await pool.query(
      'TRUNCATE guest_sync_batches, entries, accounts, family_members, families, sessions, users RESTART IDENTITY CASCADE'
    );

    type MockOAuthHandler = (
      input: string | URL | Request,
      init?: RequestInit
    ) => Promise<Response>;

    let activeOAuthHandler: MockOAuthHandler = async () => {
      throw new Error('Unexpected oauthFetch call');
    };
    let oauthFetchCalls = 0;

    const mockOAuthFetch: typeof fetch = async (input, init) => {
      oauthFetchCalls += 1;
      return activeOAuthHandler(input, init);
    };

    const app = createApp(pool, { oauthFetch: mockOAuthFetch });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const findSetCookie = (setCookies: string[], name: string): string | undefined =>
      setCookies.find((entry) => entry.startsWith(`${name}=`));

    const cookiePair = (setCookieHeader: string | undefined): string =>
      setCookieHeader ? setCookieHeader.split(';')[0] : '';

    const isClearedCookie = (setCookieHeader: string | undefined): boolean =>
      Boolean(
        setCookieHeader &&
          (setCookieHeader.includes('Expires=Thu, 01 Jan 1970') ||
            setCookieHeader.includes('Max-Age=0') ||
            setCookieHeader.startsWith(`${OAUTH_STATE_COOKIE_NAME}=;`))
      );

    const startOAuthFlow = async (
      query = '',
      extraHeaders: Record<string, string> = {}
    ): Promise<{
      status: number;
      location: string;
      authUrl: URL;
      state: string;
      codeChallenge: string;
      stateCookieHeader: string;
      stateCookiePair: string;
    }> => {
      const resp = await fetch(`${baseUrl}/api/auth/google${query}`, {
        redirect: 'manual',
        headers: { Accept: 'text/html', ...extraHeaders },
      });
      assert.equal(resp.status, 302);
      const location = resp.headers.get('location') || '';
      const authUrl = new URL(location);
      const stateCookieHeader = findSetCookie(resp.headers.getSetCookie(), OAUTH_STATE_COOKIE_NAME);
      assert.ok(stateCookieHeader, 'Expected OAuth state cookie to be set');
      return {
        status: resp.status,
        location,
        authUrl,
        state: authUrl.searchParams.get('state') || '',
        codeChallenge: authUrl.searchParams.get('code_challenge') || '',
        stateCookieHeader,
        stateCookiePair: cookiePair(stateCookieHeader),
      };
    };

    try {
      // -----------------------------------------------------------------------
      // 1. Unconfigured & whitespace env vars
      // -----------------------------------------------------------------------
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      delete process.env.APP_URL;
      delete process.env.COOKIE_SECURE;

      const providersUnset = await apiCall(baseUrl, '/api/auth/providers');
      assert.equal(providersUnset.status, 200);
      assert.deepEqual(providersUnset.body, { googleEnabled: false });

      process.env.GOOGLE_CLIENT_ID = '   ';
      process.env.GOOGLE_CLIENT_SECRET = '\t \n';
      const providersWhitespace = await apiCall(baseUrl, '/api/auth/providers');
      assert.equal(providersWhitespace.status, 200);
      assert.deepEqual(providersWhitespace.body, { googleEnabled: false });

      // Partial config (only one set) must also report false
      process.env.GOOGLE_CLIENT_ID = 'only-client-id';
      process.env.GOOGLE_CLIENT_SECRET = '   ';
      const providersPartial = await apiCall(baseUrl, '/api/auth/providers');
      assert.equal(providersPartial.status, 200);
      assert.deepEqual(providersPartial.body, { googleEnabled: false });

      // HTML browser navigation when unconfigured -> 302 redirect preserving mode & invite
      const unconfiguredHtmlDefault = await fetch(`${baseUrl}/api/auth/google`, {
        redirect: 'manual',
        headers: { Accept: 'text/html,application/xhtml+xml' },
      });
      assert.equal(unconfiguredHtmlDefault.status, 302);
      assert.equal(
        unconfiguredHtmlDefault.headers.get('location'),
        '/?auth_error=google_not_configured'
      );

      const unconfiguredHtmlSignup = await fetch(
        `${baseUrl}/api/auth/google?mode=signup&invite=fam12345`,
        {
          redirect: 'manual',
          headers: { Accept: 'text/html' },
        }
      );
      assert.equal(unconfiguredHtmlSignup.status, 302);
      assert.equal(
        unconfiguredHtmlSignup.headers.get('location'),
        '/?auth_error=google_not_configured&auth_mode=signup&invite=FAM12345'
      );

      // JSON caller when unconfigured -> 501 JSON error
      const unconfiguredJson = await fetch(`${baseUrl}/api/auth/google`, {
        redirect: 'manual',
        headers: { Accept: 'application/json' },
      });
      assert.equal(unconfiguredJson.status, 501);
      const unconfiguredJsonBody = (await unconfiguredJson.json()) as { error?: string };
      assert.equal(unconfiguredJsonBody.error, 'Google Sign-In is not configured on this server.');

      // Callback when unconfigured -> 302 redirect
      const unconfiguredCallback = await fetch(`${baseUrl}/api/auth/google/callback?code=x&state=y`, {
        redirect: 'manual',
      });
      assert.equal(unconfiguredCallback.status, 302);
      assert.equal(
        unconfiguredCallback.headers.get('location'),
        '/?auth_error=google_not_configured'
      );

      // -----------------------------------------------------------------------
      // 2. Authorization redirect, PKCE S256 & multi-proxy X-Forwarded-* headers
      // -----------------------------------------------------------------------
      process.env.GOOGLE_CLIENT_ID = '  test-client-id.apps.googleusercontent.com  ';
      process.env.GOOGLE_CLIENT_SECRET = '  test-client-secret  ';
      delete process.env.APP_URL;

      const providersEnabled = await apiCall(baseUrl, '/api/auth/providers');
      assert.equal(providersEnabled.status, 200);
      assert.deepEqual(providersEnabled.body, { googleEnabled: true });

      const multiProxyStart = await startOAuthFlow('?mode=signup&invite=FAM12345&currency=$', {
        'X-Forwarded-Proto': 'https, http',
        'X-Forwarded-Host': 'finance.example.com, internal.local:3001',
      });
      assert.equal(multiProxyStart.authUrl.origin, 'https://accounts.google.com');
      assert.equal(multiProxyStart.authUrl.pathname, '/o/oauth2/v2/auth');
      assert.equal(
        multiProxyStart.authUrl.searchParams.get('client_id'),
        'test-client-id.apps.googleusercontent.com'
      );
      assert.equal(
        multiProxyStart.authUrl.searchParams.get('redirect_uri'),
        'https://finance.example.com/api/auth/google/callback'
      );
      assert.equal(multiProxyStart.authUrl.searchParams.get('response_type'), 'code');
      assert.equal(multiProxyStart.authUrl.searchParams.get('scope'), 'openid email profile');
      assert.equal(multiProxyStart.authUrl.searchParams.get('prompt'), 'select_account');
      assert.equal(multiProxyStart.authUrl.searchParams.get('code_challenge_method'), 'S256');
      assert.ok(multiProxyStart.state.length >= 24);
      assert.ok(multiProxyStart.codeChallenge.length >= 40);
      assert.match(multiProxyStart.stateCookieHeader, /HttpOnly/i);
      assert.match(multiProxyStart.stateCookieHeader, /SameSite=Lax/i);
      assert.match(multiProxyStart.stateCookieHeader, /Secure/i);

      // APP_URL overrides X-Forwarded-* and strips trailing slashes
      process.env.APP_URL = '  https://canonical.fintrack.eu///  ';
      const canonicalStart = await startOAuthFlow('?mode=signin', {
        'X-Forwarded-Proto': 'http',
        'X-Forwarded-Host': 'spoofed.example.com',
      });
      assert.equal(
        canonicalStart.authUrl.searchParams.get('redirect_uri'),
        'https://canonical.fintrack.eu/api/auth/google/callback'
      );
      process.env.APP_URL = baseUrl;

      // -----------------------------------------------------------------------
      // 3. First-user Google Sign-Up (Admin Bootstrap + Currency + Invite + PKCE check)
      // -----------------------------------------------------------------------
      const firstStart = await startOAuthFlow('?mode=signup&invite=FAM12345&currency=$');
      let capturedCodeVerifier = '';
      let capturedTokenParams: URLSearchParams | null = null;
      let capturedAuthHeader = '';

      activeOAuthHandler = async (input, init) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          capturedTokenParams = new URLSearchParams(String(init?.body || ''));
          capturedCodeVerifier = capturedTokenParams.get('code_verifier') || '';
          return new Response(JSON.stringify({ access_token: 'mock-access-token-1' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://openidconnect.googleapis.com/v1/userinfo') {
          const headers = new Headers(init?.headers);
          capturedAuthHeader = headers.get('authorization') || '';
          return new Response(
            JSON.stringify({
              sub: 'google-sub-admin-1',
              email: 'Alice.Google@Example.COM',
              email_verified: true,
              name: 'Alice Google',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        throw new Error(`Unexpected URL: ${url}`);
      };

      const firstCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=auth-code-1&state=${encodeURIComponent(firstStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: firstStart.stateCookiePair },
        }
      );
      assert.equal(firstCb.status, 302);
      assert.equal(firstCb.headers.get('location'), '/?invite=FAM12345');

      const firstCbCookies = firstCb.headers.getSetCookie();
      assert.ok(isClearedCookie(findSetCookie(firstCbCookies, OAUTH_STATE_COOKIE_NAME)));
      const adminSessionHeader = findSetCookie(firstCbCookies, SESSION_COOKIE_NAME);
      assert.ok(adminSessionHeader);
      assert.match(adminSessionHeader, /HttpOnly/i);
      const adminCookie = cookiePair(adminSessionHeader);

      // Verify PKCE S256 challenge matches SHA-256(code_verifier)
      assert.ok(capturedCodeVerifier.length >= 40);
      const computedChallenge = crypto
        .createHash('sha256')
        .update(capturedCodeVerifier)
        .digest('base64url');
      assert.equal(computedChallenge, firstStart.codeChallenge);
      assert.equal(capturedTokenParams!.get('client_id'), 'test-client-id.apps.googleusercontent.com');
      assert.equal(capturedTokenParams!.get('client_secret'), 'test-client-secret');
      assert.equal(capturedTokenParams!.get('grant_type'), 'authorization_code');
      assert.equal(capturedTokenParams!.get('code'), 'auth-code-1');
      assert.equal(capturedTokenParams!.get('redirect_uri'), `${baseUrl}/api/auth/google/callback`);
      assert.equal(capturedAuthHeader, 'Bearer mock-access-token-1');

      const adminMe = await apiCall(baseUrl, '/api/auth/me', { cookie: adminCookie });
      assert.equal(adminMe.status, 200);
      assert.equal(adminMe.body.user.email, 'alice.google@example.com');
      assert.equal(adminMe.body.user.displayName, 'Alice Google');
      assert.equal(adminMe.body.user.role, 'admin');
      assert.equal(adminMe.body.user.status, 'approved');
      assert.equal(adminMe.body.user.hasGoogle, true);
      assert.equal(adminMe.body.user.hasPassword, false);
      assert.equal(adminMe.body.user.currencySymbol, '$');

      const adminState = await apiCall(baseUrl, '/api/state', { cookie: adminCookie });
      assert.equal(adminState.status, 200);
      assert.equal(adminState.body.profile.currencySymbol, '$');

      // -----------------------------------------------------------------------
      // 4. Second-user Google Sign-Up (Pending Approval Gate + invalid currency fallback)
      // -----------------------------------------------------------------------
      const secondStart = await startOAuthFlow('?mode=signup&currency=12345');
      activeOAuthHandler = async (input) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'mock-access-token-2' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-sub-pending-2',
            email: 'bob.google@example.com',
            email_verified: true,
            name: 'Bob Google',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const secondCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=auth-code-2&state=${encodeURIComponent(secondStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: secondStart.stateCookiePair },
        }
      );
      assert.equal(secondCb.status, 302);
      assert.equal(secondCb.headers.get('location'), '/');

      const bobSessionCookie = cookiePair(
        findSetCookie(secondCb.headers.getSetCookie(), SESSION_COOKIE_NAME)
      );
      assert.ok(bobSessionCookie);

      const bobMe = await apiCall(baseUrl, '/api/auth/me', { cookie: bobSessionCookie });
      assert.equal(bobMe.status, 200);
      assert.equal(bobMe.body.user.role, 'user');
      assert.equal(bobMe.body.user.status, 'pending');
      assert.equal(bobMe.body.user.hasGoogle, true);
      assert.equal(bobMe.body.user.hasPassword, false);
      assert.equal(bobMe.body.user.currencySymbol, '€');

      const bobState = await apiCall(baseUrl, '/api/state', { cookie: bobSessionCookie });
      assert.equal(bobState.status, 403);

      // -----------------------------------------------------------------------
      // 5. Returning Google Sign-In (google_sub match even after email change)
      // -----------------------------------------------------------------------
      const adminEmailChange = await apiCall(baseUrl, '/api/user/email', {
        method: 'PATCH',
        cookie: adminCookie,
        body: { email: 'alice.ledger@example.com' },
      });
      assert.equal(adminEmailChange.status, 200);

      const returningStart = await startOAuthFlow('?mode=signin&currency=£');
      activeOAuthHandler = async (input) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'mock-access-token-3' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-sub-admin-1',
            email: 'alice.google@example.com',
            email_verified: true,
            name: 'Alice Google Renamed',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const returningCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=auth-code-3&state=${encodeURIComponent(returningStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: returningStart.stateCookiePair },
        }
      );
      assert.equal(returningCb.status, 302);
      assert.equal(returningCb.headers.get('location'), '/');
      const returningCookie = cookiePair(
        findSetCookie(returningCb.headers.getSetCookie(), SESSION_COOKIE_NAME)
      );
      assert.ok(returningCookie);

      const returningMe = await apiCall(baseUrl, '/api/auth/me', { cookie: returningCookie });
      assert.equal(returningMe.status, 200);
      assert.equal(returningMe.body.user.uid, adminMe.body.user.uid);
      assert.equal(returningMe.body.user.email, 'alice.ledger@example.com');
      assert.equal(returningMe.body.user.currencySymbol, '$');

      const userCountAfterReturn = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM users'
      );
      assert.equal(userCountAfterReturn.rows[0].cnt, 2);

      // -----------------------------------------------------------------------
      // 6. Existing Email/Password Account Linking & google_sub Conflict Protection
      // -----------------------------------------------------------------------
      const claraReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: {
          email: 'clara@example.com',
          password: 'clarapassword123',
          displayName: 'Clara Password',
          currencySymbol: '£',
        },
      });
      assert.equal(claraReg.status, 201);
      assert.equal(claraReg.body.user.hasPassword, true);
      assert.equal(claraReg.body.user.hasGoogle, false);
      const claraUid = claraReg.body.user.uid as string;

      // Link Google sub to Clara's existing email/password account
      const linkStart = await startOAuthFlow('?mode=signin&currency=$');
      activeOAuthHandler = async (input) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'mock-access-token-link' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-sub-clara-1',
            email: 'CLARA@example.com',
            email_verified: true,
            name: 'Clara Google',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const linkCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=auth-code-link&state=${encodeURIComponent(linkStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: linkStart.stateCookiePair },
        }
      );
      assert.equal(linkCb.status, 302);
      assert.equal(linkCb.headers.get('location'), '/');
      const claraLinkedCookie = cookiePair(
        findSetCookie(linkCb.headers.getSetCookie(), SESSION_COOKIE_NAME)
      );
      assert.ok(claraLinkedCookie);

      const claraMe = await apiCall(baseUrl, '/api/auth/me', { cookie: claraLinkedCookie });
      assert.equal(claraMe.status, 200);
      assert.equal(claraMe.body.user.uid, claraUid);
      assert.equal(claraMe.body.user.hasPassword, true);
      assert.equal(claraMe.body.user.hasGoogle, true);
      assert.equal(claraMe.body.user.currencySymbol, '£');

      // Different Google sub attempting to claim Clara's already-linked email -> conflict
      const conflictStart = await startOAuthFlow('?mode=signup');
      activeOAuthHandler = async (input) => {
        const url = String(input);
        if (url === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'mock-access-token-conflict' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-sub-different-attacker',
            email: 'clara@example.com',
            email_verified: true,
            name: 'Conflict Attacker',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const conflictCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=auth-code-conflict&state=${encodeURIComponent(conflictStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: conflictStart.stateCookiePair },
        }
      );
      assert.equal(conflictCb.status, 302);
      assert.equal(
        conflictCb.headers.get('location'),
        '/?auth_error=google_account_conflict&auth_mode=signup'
      );
      assert.equal(
        findSetCookie(conflictCb.headers.getSetCookie(), SESSION_COOKIE_NAME),
        undefined,
        'Conflict must not issue a session cookie'
      );

      const claraDbSub = await pool.query<{ google_sub: string | null }>(
        'SELECT google_sub FROM users WHERE uid = $1',
        [claraUid]
      );
      assert.equal(claraDbSub.rows[0].google_sub, 'google-sub-clara-1');

      // -----------------------------------------------------------------------
      // 7. Security & Error Paths
      // -----------------------------------------------------------------------
      // 7a. Tampered state & missing cookie -> invalid_oauth_state, clears cookie, zero upstream fetches
      const tamperedStart = await startOAuthFlow('?mode=signup');
      oauthFetchCalls = 0;
      const tamperedCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=abc&state=tampered-state-value`,
        {
          redirect: 'manual',
          headers: { Cookie: tamperedStart.stateCookiePair },
        }
      );
      assert.equal(tamperedCb.status, 302);
      assert.equal(tamperedCb.headers.get('location'), '/?auth_error=invalid_oauth_state');
      assert.ok(isClearedCookie(findSetCookie(tamperedCb.headers.getSetCookie(), OAUTH_STATE_COOKIE_NAME)));
      assert.equal(oauthFetchCalls, 0);

      const missingCookieCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=abc&state=${encodeURIComponent(tamperedStart.state)}`,
        { redirect: 'manual' }
      );
      assert.equal(missingCookieCb.status, 302);
      assert.equal(missingCookieCb.headers.get('location'), '/?auth_error=invalid_oauth_state');
      assert.equal(oauthFetchCalls, 0);

      // 7b. User cancelled (?error=access_denied) with valid state vs invalid state
      const cancelStart = await startOAuthFlow('?mode=signup&invite=FAM99999');
      const cancelValidCb = await fetch(
        `${baseUrl}/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(cancelStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: cancelStart.stateCookiePair },
        }
      );
      assert.equal(cancelValidCb.status, 302);
      assert.equal(
        cancelValidCb.headers.get('location'),
        '/?auth_error=google_access_denied&auth_mode=signup&invite=FAM99999'
      );
      assert.ok(
        isClearedCookie(findSetCookie(cancelValidCb.headers.getSetCookie(), OAUTH_STATE_COOKIE_NAME))
      );
      assert.equal(oauthFetchCalls, 0);

      const cancelBadStateCb = await fetch(
        `${baseUrl}/api/auth/google/callback?error=access_denied&state=wrong-state`,
        {
          redirect: 'manual',
          headers: { Cookie: cancelStart.stateCookiePair },
        }
      );
      assert.equal(cancelBadStateCb.status, 302);
      assert.equal(cancelBadStateCb.headers.get('location'), '/?auth_error=invalid_oauth_state');

      // 7c. Unverified email: boolean false AND string "true"
      for (const badVerifiedValue of [false, 'true'] as const) {
        const unverifiedStart = await startOAuthFlow('?mode=signup');
        activeOAuthHandler = async (input) => {
          const url = String(input);
          if (url === 'https://oauth2.googleapis.com/token') {
            return new Response(JSON.stringify({ access_token: 'mock-access-unverified' }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({
              sub: `google-sub-unverified-${String(badVerifiedValue)}`,
              email: 'unverified@example.com',
              email_verified: badVerifiedValue,
              name: 'Unverified User',
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        };

        const unverifiedCb = await fetch(
          `${baseUrl}/api/auth/google/callback?code=code-unv&state=${encodeURIComponent(unverifiedStart.state)}`,
          {
            redirect: 'manual',
            headers: { Cookie: unverifiedStart.stateCookiePair },
          }
        );
        assert.equal(unverifiedCb.status, 302);
        assert.equal(
          unverifiedCb.headers.get('location'),
          '/?auth_error=google_unverified_email&auth_mode=signup'
        );
        assert.equal(findSetCookie(unverifiedCb.headers.getSetCookie(), SESSION_COOKIE_NAME), undefined);
      }

      const unverifiedCount = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM users WHERE email = $1',
        ['unverified@example.com']
      );
      assert.equal(unverifiedCount.rows[0].cnt, 0);

      // 7d. Upstream token failures (HTTP 500, rejected fetch promise, missing access_token)
      const token500Start = await startOAuthFlow('?mode=signin');
      activeOAuthHandler = async () => new Response('upstream error', { status: 500 });
      const token500Cb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=code-t500&state=${encodeURIComponent(token500Start.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: token500Start.stateCookiePair },
        }
      );
      assert.equal(token500Cb.status, 302);
      assert.equal(token500Cb.headers.get('location'), '/?auth_error=google_token_exchange_failed');

      const tokenRejectStart = await startOAuthFlow('?mode=signup');
      activeOAuthHandler = async () => {
        throw new Error('ECONNRESET');
      };
      const tokenRejectCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=code-trej&state=${encodeURIComponent(tokenRejectStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: tokenRejectStart.stateCookiePair },
        }
      );
      assert.equal(tokenRejectCb.status, 302);
      assert.equal(
        tokenRejectCb.headers.get('location'),
        '/?auth_error=google_token_exchange_failed&auth_mode=signup'
      );

      const missingTokenStart = await startOAuthFlow('?mode=signin');
      activeOAuthHandler = async () =>
        new Response(JSON.stringify({ token_type: 'Bearer' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      const missingTokenCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=code-mtok&state=${encodeURIComponent(missingTokenStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: missingTokenStart.stateCookiePair },
        }
      );
      assert.equal(missingTokenCb.status, 302);
      assert.equal(missingTokenCb.headers.get('location'), '/?auth_error=google_missing_token');

      // 7e. Upstream userinfo failures (HTTP 500 and rejected fetch promise)
      const userinfo500Start = await startOAuthFlow('?mode=signin');
      activeOAuthHandler = async (input) => {
        if (String(input) === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'mock-access-ui500' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('userinfo error', { status: 500 });
      };
      const userinfo500Cb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=code-ui500&state=${encodeURIComponent(userinfo500Start.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: userinfo500Start.stateCookiePair },
        }
      );
      assert.equal(userinfo500Cb.status, 302);
      assert.equal(userinfo500Cb.headers.get('location'), '/?auth_error=google_userinfo_failed');

      const userinfoRejectStart = await startOAuthFlow('?mode=signup');
      activeOAuthHandler = async (input) => {
        if (String(input) === 'https://oauth2.googleapis.com/token') {
          return new Response(JSON.stringify({ access_token: 'mock-access-uirej' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw new Error('ETIMEDOUT');
      };
      const userinfoRejectCb = await fetch(
        `${baseUrl}/api/auth/google/callback?code=code-uirej&state=${encodeURIComponent(userinfoRejectStart.state)}`,
        {
          redirect: 'manual',
          headers: { Cookie: userinfoRejectStart.stateCookiePair },
        }
      );
      assert.equal(userinfoRejectCb.status, 302);
      assert.equal(
        userinfoRejectCb.headers.get('location'),
        '/?auth_error=google_userinfo_failed&auth_mode=signup'
      );
    } finally {
      restoreEnvKey('GOOGLE_CLIENT_ID');
      restoreEnvKey('GOOGLE_CLIENT_SECRET');
      restoreEnvKey('APP_URL');
      restoreEnvKey('COOKIE_SECURE');
      server.close();
      await pool.end();
    }
  }
);

test(
  'Subscription Calendar: FX rates, preferences, CRUD, scoped edits/splits, overrides, auth isolation, guest sync, and user deletion handover',
  { skip: !DATABASE_URL && 'DATABASE_URL not set; skipping PostgreSQL integration test' },
  async () => {
    const pool = createPool(DATABASE_URL);
    await runMigrations(pool);
    await pool.query(
      'TRUNCATE subscription_overrides, subscriptions, guest_sync_batches, entries, accounts, family_members, families, sessions, users RESTART IDENTITY CASCADE'
    );

    let liveFxCalls = 0;
    const mockLiveFxFetch: typeof fetch = async () => {
      liveFxCalls++;
      return new Response(
        JSON.stringify({
          base: 'EUR',
          rates: { USD: 1.12, GBP: 0.86 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const app = createApp(pool, { fxFetch: mockLiveFxFetch });
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Secondary app instance with failing FX upstream to verify offline static fallback
    const offlineApp = createApp(pool, {
      fxFetch: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const offlineServer = await new Promise<ReturnType<typeof offlineApp.listen>>((resolve) => {
      const s = offlineApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    const offlineBaseUrl = `http://127.0.0.1:${(offlineServer.address() as AddressInfo).port}`;

    try {
      // 1. GET /api/fx-rates (public, live fetch + caching + static fallback)
      const fx1 = await apiCall(baseUrl, '/api/fx-rates');
      assert.equal(fx1.status, 200);
      assert.equal(fx1.body.base, 'EUR');
      assert.equal(fx1.body.source, 'live');
      assert.equal(fx1.body.rates.EUR, 1);
      assert.equal(fx1.body.rates.USD, 1.12);
      assert.equal(fx1.body.rates.GBP, 0.86);
      assert.equal(fx1.body.rates.UAH, 44.5); // merged from static fallback
      assert.equal(liveFxCalls, 1);

      const fx2 = await apiCall(baseUrl, '/api/fx-rates');
      assert.equal(fx2.status, 200);
      assert.equal(fx2.body.source, 'live');
      assert.equal(liveFxCalls, 1); // served from in-memory cache

      const fxOffline = await apiCall(offlineBaseUrl, '/api/fx-rates');
      assert.equal(fxOffline.status, 200);
      assert.equal(fxOffline.body.base, 'EUR');
      assert.equal(fxOffline.body.source, 'fallback');
      assert.equal(fxOffline.body.rates.EUR, 1);
      assert.equal(fxOffline.body.rates.USD, 1.08);

      // 2. Register Alice (admin), Bob (pending -> approved), Charlie (approved solo), Dana (pending)
      const aliceReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'alice.sub@test.eu', password: 'password123', displayName: 'Alice' },
      });
      assert.equal(aliceReg.status, 201);
      assert.equal(aliceReg.body.user.defaultReminderDays, 3);
      const aliceCookie = aliceReg.cookie!;

      const bobReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'bob.sub@test.eu', password: 'password123', displayName: 'Bob' },
      });
      assert.equal(bobReg.status, 201);
      const bobUid = bobReg.body.user.uid as string;
      const bobCookie = bobReg.cookie!;

      const charlieReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'charlie.sub@test.eu', password: 'password123', displayName: 'Charlie' },
      });
      assert.equal(charlieReg.status, 201);
      const charlieUid = charlieReg.body.user.uid as string;
      const charlieCookie = charlieReg.cookie!;

      const danaReg = await apiCall(baseUrl, '/api/auth/register', {
        method: 'POST',
        body: { email: 'dana.sub@test.eu', password: 'password123', displayName: 'Dana' },
      });
      assert.equal(danaReg.status, 201);
      const danaCookie = danaReg.cookie!;

      // Pending user is blocked from creating subscriptions
      const pendingSubCreate = await apiCall(baseUrl, '/api/subscriptions', {
        method: 'POST',
        cookie: danaCookie,
        body: {
          name: 'Blocked Sub',
          scope: 'personal',
          kind: 'one_off',
          amount: 10,
          currencyCode: 'EUR',
          startDate: '2026-06-01',
          endDate: '2026-06-01',
        },
      });
      assert.equal(pendingSubCreate.status, 403);

      // Approve Bob (as admin so Alice can later delete her own account) and Charlie
      assert.equal(
        (
          await apiCall(baseUrl, `/api/admin/users/${bobUid}`, {
            method: 'PATCH',
            cookie: aliceCookie,
            body: { status: 'approved', role: 'admin' },
          })
        ).status,
        200
      );
      assert.equal(
        (
          await apiCall(baseUrl, `/api/admin/users/${charlieUid}`, {
            method: 'PATCH',
            cookie: aliceCookie,
            body: { status: 'approved', role: 'user' },
          })
        ).status,
        200
      );

      // 3. PATCH /api/user/preferences (defaultReminderDays validation & updates)
      assert.equal(
        (
          await apiCall(baseUrl, '/api/user/preferences', {
            method: 'PATCH',
            cookie: aliceCookie,
            body: {},
          })
        ).status,
        400
      );
      for (const badDays of [-1, 61, 2.5, 'abc']) {
        const res = await apiCall(baseUrl, '/api/user/preferences', {
          method: 'PATCH',
          cookie: aliceCookie,
          body: { defaultReminderDays: badDays },
        });
        assert.equal(res.status, 400);
      }

      const prefUpdate1 = await apiCall(baseUrl, '/api/user/preferences', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { defaultReminderDays: 7 },
      });
      assert.equal(prefUpdate1.status, 200);
      assert.equal(prefUpdate1.body.user.defaultReminderDays, 7);
      assert.equal(prefUpdate1.body.user.currencySymbol, '€');

      const prefUpdate2 = await apiCall(baseUrl, '/api/user/preferences', {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { currencySymbol: '$', defaultReminderDays: 0 },
      });
      assert.equal(prefUpdate2.status, 200);
      assert.equal(prefUpdate2.body.user.defaultReminderDays, 0);
      assert.equal(prefUpdate2.body.user.currencySymbol, '$');

      // 4. Validation checks on POST /api/subscriptions
      const csrfBlocked = await apiCall(baseUrl, '/api/subscriptions', {
        method: 'POST',
        cookie: aliceCookie,
        skipCsrf: true,
        body: {
          name: 'No CSRF',
          scope: 'personal',
          kind: 'one_off',
          amount: 10,
          currencyCode: 'EUR',
          startDate: '2026-05-01',
          endDate: '2026-05-01',
        },
      });
      assert.equal(csrfBlocked.status, 403);

      // Invalid calendar date
      assert.equal(
        (
          await apiCall(baseUrl, '/api/subscriptions', {
            method: 'POST',
            cookie: aliceCookie,
            body: {
              name: 'Bad Date',
              scope: 'personal',
              kind: 'recurring',
              amount: 10,
              currencyCode: 'EUR',
              frequency: 'monthly',
              startDate: '2026-02-30',
              endDate: '2026-12-30',
            },
          })
        ).status,
        400
      );

      // Span > 25 years
      assert.equal(
        (
          await apiCall(baseUrl, '/api/subscriptions', {
            method: 'POST',
            cookie: aliceCookie,
            body: {
              name: 'Too Long',
              scope: 'personal',
              kind: 'recurring',
              amount: 10,
              currencyCode: 'EUR',
              frequency: 'monthly',
              startDate: '2026-01-01',
              endDate: '2055-01-01',
            },
          })
        ).status,
        400
      );

      // Invalid domain
      assert.equal(
        (
          await apiCall(baseUrl, '/api/subscriptions', {
            method: 'POST',
            cookie: aliceCookie,
            body: {
              name: 'Bad Domain',
              scope: 'personal',
              kind: 'one_off',
              amount: 10,
              currencyCode: 'EUR',
              startDate: '2026-05-01',
              endDate: '2026-05-01',
              websiteDomain: 'not a valid domain',
            },
          })
        ).status,
        400
      );

      // Family scope before joining a family -> 400
      assert.equal(
        (
          await apiCall(baseUrl, '/api/subscriptions', {
            method: 'POST',
            cookie: aliceCookie,
            body: {
              name: 'No Family Yet',
              scope: 'family',
              kind: 'one_off',
              amount: 20,
              currencyCode: 'EUR',
              startDate: '2026-05-01',
              endDate: '2026-05-01',
            },
          })
        ).status,
        400
      );

      // 5. Create Alice's recurring personal subscription & test overrides + scoped edits
      const createSub = await apiCall(baseUrl, '/api/subscriptions', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          name: 'Spotify Duo',
          scope: 'personal',
          kind: 'recurring',
          amount: 14.99,
          currencyCode: 'usd',
          customFxRate: 0.92,
          frequency: 'monthly',
          startDate: '2026-01-15',
          endDate: '2026-06-15',
          websiteDomain: 'https://www.Spotify.com/account',
          reminderDaysBefore: 5,
          note: 'Music plan',
        },
      });
      assert.equal(createSub.status, 201);
      const subId = createSub.body.subscription.id as string;
      assert.equal(createSub.body.subscription.websiteDomain, 'spotify.com');
      assert.equal(createSub.body.subscription.currencyCode, 'USD');
      assert.equal(createSub.body.subscription.amount, 14.99);
      assert.equal(createSub.body.subscription.customFxRate, 0.92);
      assert.equal(createSub.body.subscription.reminderDaysBefore, 5);
      assert.deepEqual(createSub.body.subscription.overrides, []);

      // Add skip override on 2026-02-15 and modify override on 2026-05-15
      const skipOv = await apiCall(baseUrl, `/api/subscriptions/${subId}/overrides`, {
        method: 'POST',
        cookie: aliceCookie,
        body: { originalDate: '2026-02-15', action: 'skip' },
      });
      assert.equal(skipOv.status, 200);
      assert.equal(skipOv.body.subscription.overrides.length, 1);
      assert.equal(skipOv.body.subscription.overrides[0].action, 'skip');

      const modOv = await apiCall(baseUrl, `/api/subscriptions/${subId}/overrides`, {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          originalDate: '2026-05-15',
          action: 'modify',
          overrideDate: '2026-05-18',
          overrideAmount: 19.99,
          overrideNote: 'Promo ended',
        },
      });
      assert.equal(modOv.status, 200);
      assert.equal(modOv.body.subscription.overrides.length, 2);

      // Edit single occurrence via editScope: 'this' on 2026-03-15
      const editThis = await apiCall(baseUrl, `/api/subscriptions/${subId}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: {
          editScope: 'this',
          occurrenceDate: '2026-03-15',
          startDate: '2026-03-17',
          amount: 16.5,
          note: 'One-time fee',
        },
      });
      assert.equal(editThis.status, 200);
      assert.equal(editThis.body.subscription.amount, 14.99); // base series unchanged
      assert.equal(editThis.body.subscription.overrides.length, 3);
      const marOv = editThis.body.subscription.overrides.find(
        (o: { originalDate: string }) => o.originalDate === '2026-03-15'
      );
      assert.equal(marOv.overrideDate, '2026-03-17');
      assert.equal(marOv.overrideAmount, 16.5);
      assert.equal(marOv.overrideNote, 'One-time fee');

      // Delete the March override
      const delOv = await apiCall(
        baseUrl,
        `/api/subscriptions/${subId}/overrides/2026-03-15`,
        { method: 'DELETE', cookie: aliceCookie }
      );
      assert.equal(delOv.status, 200);
      assert.equal(delOv.body.subscription.overrides.length, 2);

      // Invalid split date -> 400
      const badSplit = await apiCall(baseUrl, `/api/subscriptions/${subId}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: {
          editScope: 'this_and_future',
          occurrenceDate: '2026-04-20',
          amount: 22,
        },
      });
      assert.equal(badSplit.status, 400);

      // Valid split via editScope: 'this_and_future' at 2026-04-15
      // Prior series should end at 2026-03-15 and keep 2026-02-15 override;
      // New split series should start at 2026-04-15 with amount 22 and receive re-parented 2026-05-15 override.
      const splitRes = await apiCall(baseUrl, `/api/subscriptions/${subId}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: {
          editScope: 'this_and_future',
          occurrenceDate: '2026-04-15',
          amount: 22,
          note: 'Upgraded plan',
        },
      });
      assert.equal(splitRes.status, 200);
      assert.equal(splitRes.body.subscription.endDate, '2026-03-15');
      assert.equal(splitRes.body.subscription.overrides.length, 1);
      assert.equal(splitRes.body.subscription.overrides[0].originalDate, '2026-02-15');

      assert.ok(splitRes.body.splitSubscription);
      const splitSubId = splitRes.body.splitSubscription.id as string;
      assert.equal(splitRes.body.splitSubscription.startDate, '2026-04-15');
      assert.equal(splitRes.body.splitSubscription.endDate, '2026-06-15');
      assert.equal(splitRes.body.splitSubscription.amount, 22);
      assert.equal(splitRes.body.splitSubscription.note, 'Upgraded plan');
      assert.equal(splitRes.body.splitSubscription.overrides.length, 1);
      assert.equal(splitRes.body.splitSubscription.overrides[0].originalDate, '2026-05-15');

      // editScope: 'all' with clearOverrides: true
      const editAll = await apiCall(baseUrl, `/api/subscriptions/${splitSubId}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: {
          editScope: 'all',
          name: 'Spotify Family',
          clearOverrides: true,
        },
      });
      assert.equal(editAll.status, 200);
      assert.equal(editAll.body.subscription.name, 'Spotify Family');
      assert.equal(editAll.body.subscription.customFxRate, 0.92);
      assert.equal(editAll.body.subscription.reminderDaysBefore, 5);
      assert.deepEqual(editAll.body.subscription.overrides, []);

      // editScope: 'all' clearing customFxRate and reminderDaysBefore via explicit null
      const clearNullable = await apiCall(baseUrl, `/api/subscriptions/${splitSubId}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: {
          editScope: 'all',
          customFxRate: null,
          reminderDaysBefore: null,
        },
      });
      assert.equal(clearNullable.status, 200);
      assert.equal(clearNullable.body.subscription.customFxRate, undefined);
      assert.equal(clearNullable.body.subscription.reminderDaysBefore, undefined);

      // Status transitions: paused -> cancelled (with endDate) -> active
      const pauseRes = await apiCall(baseUrl, `/api/subscriptions/${splitSubId}/status`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'paused', effectiveDate: '2026-05-01' },
      });
      assert.equal(pauseRes.status, 200);
      assert.equal(pauseRes.body.subscription.status, 'paused');
      assert.equal(pauseRes.body.subscription.statusChangedAt, '2026-05-01');

      const resumeRes = await apiCall(baseUrl, `/api/subscriptions/${splitSubId}/status`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { status: 'active' },
      });
      assert.equal(resumeRes.status, 200);
      assert.equal(resumeRes.body.subscription.status, 'active');
      assert.equal(resumeRes.body.subscription.statusChangedAt, undefined);

      // 6. Family workspace & authorization isolation
      const famCreate = await apiCall(baseUrl, '/api/families', {
        method: 'POST',
        cookie: aliceCookie,
        body: { name: 'Subs Family' },
      });
      assert.equal(famCreate.status, 201);
      const inviteCode = famCreate.body.family.inviteCode as string;

      assert.equal(
        (
          await apiCall(baseUrl, '/api/families/join', {
            method: 'POST',
            cookie: bobCookie,
            body: { inviteCode },
          })
        ).status,
        200
      );

      // Bob cannot mutate Alice's personal subscription
      assert.equal(
        (
          await apiCall(baseUrl, `/api/subscriptions/${subId}`, {
            method: 'PATCH',
            cookie: bobCookie,
            body: { name: 'Hijacked' },
          })
        ).status,
        403
      );
      assert.equal(
        (
          await apiCall(baseUrl, `/api/subscriptions/${subId}`, {
            method: 'DELETE',
            cookie: bobCookie,
          })
        ).status,
        403
      );

      // Alice creates a shared family subscription
      const famSubCreate = await apiCall(baseUrl, '/api/subscriptions', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          name: 'Home Fiber Internet',
          scope: 'family',
          kind: 'recurring',
          amount: 49.9,
          currencyCode: 'EUR',
          frequency: 'monthly',
          startDate: '2026-01-01',
          endDate: '2027-01-01',
        },
      });
      assert.equal(famSubCreate.status, 201);
      const famSubId = famSubCreate.body.subscription.id as string;

      // Bob sees family subscription in GET /api/state (but not Alice's personal ones)
      const bobState = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobState.status, 200);
      assert.equal(bobState.body.personalSubscriptions.length, 0);
      assert.equal(bobState.body.familySubscriptions.length, 1);
      assert.equal(bobState.body.familySubscriptions[0].id, famSubId);

      // Bob can update family subscription; non-member Charlie gets 403
      const bobEditFam = await apiCall(baseUrl, `/api/subscriptions/${famSubId}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { note: 'Updated by Bob' },
      });
      assert.equal(bobEditFam.status, 200);
      assert.equal(bobEditFam.body.subscription.note, 'Updated by Bob');

      const charlieEditFam = await apiCall(baseUrl, `/api/subscriptions/${famSubId}`, {
        method: 'PATCH',
        cookie: charlieCookie,
        body: { note: 'Intruder' },
      });
      assert.equal(charlieEditFam.status, 403);

      // Workspace scope change: Alice creates a personal sub, moves it to Family, then Bob moves it to Personal
      const scopeTestCreate = await apiCall(baseUrl, '/api/subscriptions', {
        method: 'POST',
        cookie: aliceCookie,
        body: {
          name: 'Scope Move Test',
          scope: 'personal',
          kind: 'recurring',
          amount: 19.99,
          currencyCode: 'EUR',
          frequency: 'monthly',
          startDate: '2026-01-15',
          endDate: '2026-12-15',
        },
      });
      assert.equal(scopeTestCreate.status, 201);
      const scopeTestSubId = scopeTestCreate.body.subscription.id as string;

      const moveToFam = await apiCall(baseUrl, `/api/subscriptions/${scopeTestSubId}`, {
        method: 'PATCH',
        cookie: aliceCookie,
        body: { editScope: 'all', scope: 'family' },
      });
      assert.equal(moveToFam.status, 200);
      assert.equal(moveToFam.body.subscription.scope, 'family');
      assert.equal(moveToFam.body.subscription.familyId, inviteCode);

      // Bob now sees both family subscriptions
      const bobStateAfterMove = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobStateAfterMove.status, 200);
      assert.equal(bobStateAfterMove.body.familySubscriptions.length, 2);

      // Bob moves scopeTestSubId to Personal -> becomes Bob's personal subscription and leaves Family
      const bobMoveToPersonal = await apiCall(baseUrl, `/api/subscriptions/${scopeTestSubId}`, {
        method: 'PATCH',
        cookie: bobCookie,
        body: { editScope: 'all', scope: 'personal' },
      });
      assert.equal(bobMoveToPersonal.status, 200);
      assert.equal(bobMoveToPersonal.body.subscription.scope, 'personal');
      assert.equal(bobMoveToPersonal.body.subscription.familyId, '');
      assert.equal(bobMoveToPersonal.body.subscription.ownerId, bobUid);

      // Alice can no longer mutate scopeTestSubId now that it is Bob's personal subscription
      assert.equal(
        (
          await apiCall(baseUrl, `/api/subscriptions/${scopeTestSubId}`, {
            method: 'PATCH',
            cookie: aliceCookie,
            body: { note: 'Should fail' },
          })
        ).status,
        403
      );

      // Clean up Bob's moved subscription
      assert.equal(
        (
          await apiCall(baseUrl, `/api/subscriptions/${scopeTestSubId}`, {
            method: 'DELETE',
            cookie: bobCookie,
          })
        ).status,
        200
      );

      // Charlie (not in a family) cannot move a personal subscription to Family -> 400
      const charlieSubCreate = await apiCall(baseUrl, '/api/subscriptions', {
        method: 'POST',
        cookie: charlieCookie,
        body: {
          name: 'Charlie Solo Sub',
          scope: 'personal',
          kind: 'one_off',
          amount: 10,
          currencyCode: 'EUR',
          startDate: '2026-06-01',
          endDate: '2026-06-01',
        },
      });
      assert.equal(charlieSubCreate.status, 201);
      const charlieMoveToFam = await apiCall(
        baseUrl,
        `/api/subscriptions/${charlieSubCreate.body.subscription.id}`,
        {
          method: 'PATCH',
          cookie: charlieCookie,
          body: { editScope: 'all', scope: 'family' },
        }
      );
      assert.equal(charlieMoveToFam.status, 400);
      assert.equal(
        (
          await apiCall(
            baseUrl,
            `/api/subscriptions/${charlieSubCreate.body.subscription.id}`,
            { method: 'DELETE', cookie: charlieCookie }
          )
        ).status,
        200
      );

      // 7. POST /api/sync/guest-data with subscriptions-only payload (0 accounts) & forged scope
      const syncId = 'sync_subs_only_001';
      const syncPayload = {
        syncId,
        accounts: [],
        entries: [],
        subscriptions: [
          {
            clientId: 'gsub_1',
            name: 'Netflix',
            scope: 'family', // forged: must be ignored & forced to personal
            ownerId: bobUid, // forged: must be ignored
            familyId: inviteCode, // forged: must be ignored
            kind: 'recurring',
            status: 'active',
            amount: 15.99,
            currencyCode: 'EUR',
            frequency: 'monthly',
            startDate: '2026-01-10',
            endDate: '2026-12-10',
            websiteDomain: 'netflix.com',
            note: 'HD plan',
            overrides: [
              { originalDate: '2026-02-10', action: 'skip' },
              {
                originalDate: '2026-03-10',
                action: 'modify',
                overrideAmount: 17.99,
                overrideNote: 'Price hike',
              },
            ],
          },
          {
            clientId: 'gsub_2',
            name: 'Annual Domain Renewal',
            kind: 'one_off',
            status: 'active',
            amount: 12,
            currencyCode: 'USD',
            startDate: '2026-08-01',
            endDate: '2026-08-01',
            websiteDomain: 'cloudflare.com',
            note: '',
            overrides: [],
          },
        ],
      };

      const syncRes1 = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: charlieCookie,
        body: syncPayload,
      });
      assert.equal(syncRes1.status, 200);
      assert.equal(syncRes1.body.ok, true);
      assert.equal(syncRes1.body.alreadySynced, false);
      assert.equal(syncRes1.body.accountsImported, 0);
      assert.equal(syncRes1.body.entriesImported, 0);
      assert.equal(syncRes1.body.subscriptionsImported, 2);

      // Idempotent replay
      const syncRes2 = await apiCall(baseUrl, '/api/sync/guest-data', {
        method: 'POST',
        cookie: charlieCookie,
        body: syncPayload,
      });
      assert.equal(syncRes2.status, 200);
      assert.equal(syncRes2.body.alreadySynced, true);
      assert.equal(syncRes2.body.subscriptionsImported, 2);

      const charlieState = await apiCall(baseUrl, '/api/state', { cookie: charlieCookie });
      assert.equal(charlieState.status, 200);
      assert.equal(charlieState.body.personalSubscriptions.length, 2);
      const netflix = charlieState.body.personalSubscriptions.find(
        (s: { name: string }) => s.name === 'Netflix'
      );
      assert.equal(netflix.scope, 'personal');
      assert.equal(netflix.ownerId, charlieUid);
      assert.equal(netflix.familyId, '');
      assert.equal(netflix.overrides.length, 2);

      // Delete one of Charlie's subscriptions
      assert.equal(
        (
          await apiCall(baseUrl, `/api/subscriptions/${netflix.id}`, {
            method: 'DELETE',
            cookie: charlieCookie,
          })
        ).status,
        200
      );

      // 8. DELETE /api/user reassigns Alice's family subscription to Bob & deletes personal subscriptions
      const delAlice = await apiCall(baseUrl, '/api/user', {
        method: 'DELETE',
        cookie: aliceCookie,
      });
      assert.equal(delAlice.status, 200);
      assert.equal(delAlice.body.deletedFamily, false);

      // Personal subscriptions of Alice are gone
      const leftoverPersonal = await pool.query<{ cnt: number }>(
        'SELECT COUNT(*)::int AS cnt FROM subscriptions WHERE id = ANY($1)',
        [[subId, splitSubId]]
      );
      assert.equal(leftoverPersonal.rows[0].cnt, 0);

      // Family subscription survived and is now owned by Bob
      const bobStateAfter = await apiCall(baseUrl, '/api/state', { cookie: bobCookie });
      assert.equal(bobStateAfter.status, 200);
      assert.equal(bobStateAfter.body.familySubscriptions.length, 1);
      assert.equal(bobStateAfter.body.familySubscriptions[0].id, famSubId);
      assert.equal(bobStateAfter.body.familySubscriptions[0].ownerId, bobUid);
    } finally {
      server.close();
      offlineServer.close();
      await pool.end();
    }
  }
);



