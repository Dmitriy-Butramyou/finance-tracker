import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApp } from '../dist-server/server/app.js';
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
