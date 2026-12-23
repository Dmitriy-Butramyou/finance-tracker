import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GUEST_CURRENCY_STORAGE_KEY,
  GUEST_DISPLAY_NAME,
  GUEST_OWNER_ID,
  GUEST_REMINDER_DAYS_STORAGE_KEY,
  GUEST_STORAGE_KEY,
} from './financeRepository.ts';
import { LocalStorageRepository } from './localStorageRepository.ts';
import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_REMINDER_DAYS,
  VALIDATION_LIMITS,
} from '../types/finance.ts';
import { getTodayDateString } from '../utils/formatters.ts';

class MemoryStorage implements Storage {
  private readonly store = new Map<string, string>();
  failOnSetError: Error | null = null;
  failOnGetError: Error | null = null;

  get length(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }

  getItem(key: string): string | null {
    if (this.failOnGetError) {
      throw this.failOnGetError;
    }
    return this.store.has(key) ? this.store.get(key)! : null;
  }

  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.failOnSetError) {
      throw this.failOnSetError;
    }
    this.store.set(key, value);
  }
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

test('Account CRUD & Opening Balance: positive, negative, zero balances and validation', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  assert.equal(repo.mode, 'guest');
  assert.equal(repo.hasGuestData(), false);
  assert.equal(repo.isStorageDegraded, false);

  // Positive opening balance creates deposit entry on today's date
  const { account: bank } = await repo.createAccount({
    name: '  BNP Paribas  ',
    category: 'bank',
    scope: 'personal',
    initialBalance: 500.25,
    visibleToFamily: true, // Ignored/forced false in guest mode
  });

  assert.match(bank.id, UUID_REGEX);
  assert.equal(bank.name, 'BNP Paribas');
  assert.equal(bank.category, 'bank');
  assert.equal(bank.scope, 'personal');
  assert.equal(bank.ownerId, GUEST_OWNER_ID);
  assert.equal(bank.ownerName, GUEST_DISPLAY_NAME);
  assert.equal(bank.balance, 500.25);
  assert.equal(bank.visibleToFamily, false);
  assert.equal(bank.sharedFamilyId, '');

  // Zero opening balance creates 0 entries
  const { account: wallet } = await repo.createAccount({
    name: 'Cash Wallet',
    category: 'cash',
    scope: 'personal',
    initialBalance: 0,
    visibleToFamily: false,
  });
  assert.equal(wallet.balance, 0);

  // Negative opening balance creates withdrawal entry
  const { account: overdraft } = await repo.createAccount({
    name: 'Overdraft Reserve',
    category: 'savings',
    scope: 'personal',
    initialBalance: -75.5,
    visibleToFamily: false,
  });
  assert.equal(overdraft.balance, -75.5);

  const snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.profile, null);
  assert.equal(snapshot.family, null);
  assert.equal(snapshot.personalAccounts.length, 3);
  assert.equal(snapshot.familyAccounts.length, 0);
  assert.equal(snapshot.sharedPersonalAccounts.length, 0);
  assert.equal(snapshot.personalEntries.length, 2);

  const bankOpening = snapshot.personalEntries.find((e) => e.accountId === bank.id);
  assert.ok(bankOpening);
  assert.equal(bankOpening.type, 'deposit');
  assert.equal(bankOpening.amount, 500.25);
  assert.equal(bankOpening.date, getTodayDateString());
  assert.equal(bankOpening.note, 'Opening account balance');
  assert.equal(bankOpening.isTransfer, false);

  const overdraftOpening = snapshot.personalEntries.find((e) => e.accountId === overdraft.id);
  assert.ok(overdraftOpening);
  assert.equal(overdraftOpening.type, 'withdrawal');
  assert.equal(overdraftOpening.amount, 75.5);
  assert.equal(overdraftOpening.note, 'Opening account balance');

  // Re-instantiating from same storage reloads identical data
  const reloadedRepo = new LocalStorageRepository(storage);
  const reloadedSnapshot = await reloadedRepo.getWorkspaceData();
  assert.equal(reloadedSnapshot.personalAccounts.length, 3);
  assert.equal(reloadedSnapshot.personalEntries.length, 2);

  // Rejects family scope and invalid inputs
  await assert.rejects(
    () =>
      repo.createAccount({
        name: 'Family Vault',
        category: 'bank',
        scope: 'family',
        initialBalance: 100,
        visibleToFamily: false,
      }),
    /Family workspaces/i
  );

  await assert.rejects(
    () =>
      repo.createAccount({
        name: '   ',
        category: 'bank',
        scope: 'personal',
        initialBalance: 0,
        visibleToFamily: false,
      }),
    /Account name is required/i
  );

  await assert.rejects(
    () =>
      repo.createAccount({
        name: 'A'.repeat(VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH + 1),
        category: 'bank',
        scope: 'personal',
        initialBalance: 0,
        visibleToFamily: false,
      }),
    /Account name is required/i
  );

  await assert.rejects(
    () =>
      repo.createAccount({
        name: 'Bad Category',
        category: 'crypto' as 'bank',
        scope: 'personal',
        initialBalance: 0,
        visibleToFamily: false,
      }),
    /Invalid account category/i
  );

  await assert.rejects(
    () =>
      repo.createAccount({
        name: 'Too Big',
        category: 'bank',
        scope: 'personal',
        initialBalance: VALIDATION_LIMITS.MAX_AMOUNT + 1,
        visibleToFamily: false,
      }),
    /exceeds the permitted limit/i
  );
});

test('Account count enforces SYNC_MAX_ACCOUNTS limit', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  for (let i = 0; i < VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS; i++) {
    await repo.createAccount({
      name: `Account ${i + 1}`,
      category: 'bank',
      scope: 'personal',
      initialBalance: 0,
      visibleToFamily: false,
    });
  }

  await assert.rejects(
    () =>
      repo.createAccount({
        name: 'Overflow Account',
        category: 'bank',
        scope: 'personal',
        initialBalance: 0,
        visibleToFamily: false,
      }),
    new RegExp(`${VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS}`)
  );
});

test('Rename & Delete Cascades update entry names and orphan surviving transfer legs cleanly', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  const { account: checking } = await repo.createAccount({
    name: 'Checking Old',
    category: 'bank',
    scope: 'personal',
    initialBalance: 1000,
    visibleToFamily: false,
  });
  const { account: savings } = await repo.createAccount({
    name: 'Livret A',
    category: 'savings',
    scope: 'personal',
    initialBalance: 200,
    visibleToFamily: false,
  });

  await repo.createTransfer({
    fromAccountId: checking.id,
    toAccountId: savings.id,
    amount: 250,
    date: '2026-12-02',
    note: 'Monthly save',
  });

  // Rename checking account
  const { account: renamed } = await repo.updateAccount(checking.id, {
    name: 'Checking Renamed',
    category: 'cash',
  });
  assert.equal(renamed.name, 'Checking Renamed');
  assert.equal(renamed.category, 'cash');

  let snapshot = await repo.getWorkspaceData();
  const checkingEntries = snapshot.personalEntries.filter((e) => e.accountId === checking.id);
  assert.equal(checkingEntries.length, 2);
  assert.ok(checkingEntries.every((e) => e.accountName === 'Checking Renamed'));

  const savingsTransferIn = snapshot.personalEntries.find(
    (e) => e.accountId === savings.id && e.type === 'transfer_in'
  );
  assert.ok(savingsTransferIn);
  assert.equal(savingsTransferIn.counterpartyAccountId, checking.id);
  assert.equal(savingsTransferIn.counterpartyAccountName, 'Checking Renamed');

  // Delete checking account -> cascades own entries, clears counterpartyAccountId on savings leg
  await repo.deleteAccount(checking.id);

  snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts.length, 1);
  assert.equal(snapshot.personalAccounts[0].id, savings.id);
  assert.equal(snapshot.personalAccounts[0].balance, 450);

  // Checking's own entries are gone
  assert.equal(
    snapshot.personalEntries.filter((e) => e.accountId === checking.id).length,
    0
  );

  // Surviving transfer leg preserves counterpartyAccountName and clears counterpartyAccountId
  const orphanedLeg = snapshot.personalEntries.find(
    (e) => e.accountId === savings.id && e.type === 'transfer_in'
  );
  assert.ok(orphanedLeg);
  assert.equal(orphanedLeg.counterpartyAccountId, '');
  assert.equal(orphanedLeg.counterpartyAccountName, 'Checking Renamed');

  // Editing orphaned transfer leg still updates its own account balance accurately
  await repo.updateEntry(orphanedLeg.id, {
    type: 'deposit',
    amount: 300,
    date: '2026-12-03',
    note: 'Adjusted orphaned transfer',
  });
  snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts[0].balance, 500);

  await assert.rejects(() => repo.updateAccount('missing-id', { name: 'X' }), /Account not found/i);
  await assert.rejects(() => repo.deleteAccount('missing-id'), /Account not found/i);
});

test('Entry CRUD, float cent precision (0.1 + 0.2 === 0.3), and targetBalance reconciliation', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  const { account } = await repo.createAccount({
    name: 'Precision Bank',
    category: 'bank',
    scope: 'personal',
    initialBalance: 0,
    visibleToFamily: false,
  });

  // Classic floating-point precision test: 0.1 + 0.2 === 0.3
  const r1 = await repo.createEntry({
    accountId: account.id,
    type: 'deposit',
    amount: 0.1,
    date: '2026-12-01',
    note: 'Ten cents',
  });
  assert.equal(r1.nextBalance, 0.1);
  assert.equal(r1.signedDelta, 0.1);
  assert.equal(r1.resolvedType, 'deposit');
  assert.equal(r1.resolvedAmount, 0.1);

  const r2 = await repo.createEntry({
    accountId: account.id,
    type: 'deposit',
    amount: 0.2,
    date: '2026-12-02',
    note: 'Twenty cents',
  });
  assert.equal(r2.nextBalance, 0.3);
  assert.equal(r2.signedDelta, 0.2);

  // targetBalance reconciliation (gain)
  const r3 = await repo.createEntry({
    accountId: account.id,
    type: 'deposit',
    amount: 0,
    date: '2026-12-03',
    note: 'Reconcile up',
    targetBalance: 100.3,
  });
  assert.equal(r3.resolvedType, 'deposit');
  assert.equal(r3.resolvedAmount, 100);
  assert.equal(r3.signedDelta, 100);
  assert.equal(r3.nextBalance, 100.3);

  // targetBalance reconciliation (loss)
  const r4 = await repo.createEntry({
    accountId: account.id,
    type: 'deposit',
    amount: 0,
    date: '2026-12-04',
    note: 'Reconcile down',
    targetBalance: 40.15,
  });
  assert.equal(r4.resolvedType, 'withdrawal');
  assert.equal(r4.resolvedAmount, 60.15);
  assert.equal(r4.signedDelta, -60.15);
  assert.equal(r4.nextBalance, 40.15);

  // Zero-delta targetBalance rejected
  await assert.rejects(
    () =>
      repo.createEntry({
        accountId: account.id,
        type: 'deposit',
        amount: 0,
        date: '2026-12-04',
        note: 'No change',
        targetBalance: 40.15,
      }),
    /already matches/i
  );

  // Edit entry: change r3 from deposit 100 -> withdrawal 25 (delta = -125 -> 40.15 - 125 = -84.85)
  await repo.updateEntry(r3.entry.id, {
    type: 'withdrawal',
    amount: 25,
    date: '2026-12-05',
    note: 'Corrected to expense',
  });

  let snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts[0].balance, -84.85);
  // Entries sorted date DESC
  assert.equal(snapshot.personalEntries[0].date, '2026-12-05');
  assert.equal(snapshot.personalEntries[0].note, 'Corrected to expense');

  // Delete entry r3 (withdrawal 25) reverses -25 -> adds +25 -> -59.85
  await repo.deleteEntry(r3.entry.id);
  snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts[0].balance, -59.85);
  assert.equal(snapshot.personalEntries.length, 3);

  // Validation errors
  await assert.rejects(
    () =>
      repo.createEntry({
        accountId: account.id,
        type: 'deposit',
        amount: 0,
        date: '2026-12-05',
        note: '',
      }),
    /greater than 0/i
  );
  await assert.rejects(
    () =>
      repo.createEntry({
        accountId: account.id,
        type: 'deposit',
        amount: 10,
        date: '12/05/2026',
        note: '',
      }),
    /YYYY-MM-DD/i
  );
  await assert.rejects(
    () =>
      repo.createEntry({
        accountId: account.id,
        type: 'deposit',
        amount: 10,
        date: '2026-12-05',
        note: 'x'.repeat(VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH + 1),
      }),
    /cannot exceed/i
  );
});

test('Transfer Lifecycle: create, synchronized dual-leg edit, dual-leg delete, and self-transfer rejection', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  const { account: a } = await repo.createAccount({
    name: 'Main Bank',
    category: 'bank',
    scope: 'personal',
    initialBalance: 1000,
    visibleToFamily: false,
  });
  const { account: b } = await repo.createAccount({
    name: 'Savings Vault',
    category: 'savings',
    scope: 'personal',
    initialBalance: 250,
    visibleToFamily: false,
  });

  // Self-transfer rejected
  await assert.rejects(
    () =>
      repo.createTransfer({
        fromAccountId: a.id,
        toAccountId: a.id,
        amount: 50,
        date: '2026-12-05',
        note: '',
      }),
    /must be different/i
  );

  // Create transfer with blank note -> default directional notes
  const summary = await repo.createTransfer({
    fromAccountId: a.id,
    toAccountId: b.id,
    amount: 150.75,
    date: '2026-12-05',
    note: '',
  });
  assert.deepEqual(summary, {
    fromName: 'Main Bank',
    toName: 'Savings Vault',
    amount: 150.75,
  });

  let snapshot = await repo.getWorkspaceData();
  const outLeg = snapshot.personalEntries.find((e) => e.type === 'transfer_out');
  const inLeg = snapshot.personalEntries.find((e) => e.type === 'transfer_in');
  assert.ok(outLeg && inLeg);
  assert.match(outLeg.transferGroupId, UUID_REGEX);
  assert.equal(outLeg.transferGroupId, inLeg.transferGroupId);
  assert.equal(outLeg.isTransfer, true);
  assert.equal(inLeg.isTransfer, true);
  assert.equal(outLeg.note, 'Transfer to Savings Vault');
  assert.equal(inLeg.note, 'Transfer from Main Bank');
  assert.equal(outLeg.counterpartyAccountId, b.id);
  assert.equal(outLeg.counterpartyAccountName, 'Savings Vault');
  assert.equal(inLeg.counterpartyAccountId, a.id);
  assert.equal(inLeg.counterpartyAccountName, 'Main Bank');

  const accA1 = snapshot.personalAccounts.find((x) => x.id === a.id)!;
  const accB1 = snapshot.personalAccounts.find((x) => x.id === b.id)!;
  assert.equal(accA1.balance, 849.25);
  assert.equal(accB1.balance, 400.75);

  // Edit ONE leg -> synchronizes amount, date, note, and BOTH account balances
  await repo.updateEntry(outLeg.id, {
    type: 'withdrawal',
    amount: 200.25,
    date: '2026-12-06',
    note: 'Updated savings transfer',
  });

  snapshot = await repo.getWorkspaceData();
  const updatedOut = snapshot.personalEntries.find((e) => e.id === outLeg.id)!;
  const updatedIn = snapshot.personalEntries.find((e) => e.id === inLeg.id)!;
  assert.equal(updatedOut.amount, 200.25);
  assert.equal(updatedIn.amount, 200.25);
  assert.equal(updatedOut.date, '2026-12-06');
  assert.equal(updatedIn.date, '2026-12-06');
  assert.equal(updatedOut.note, 'Updated savings transfer');
  assert.equal(updatedIn.note, 'Updated savings transfer');
  assert.equal(snapshot.personalAccounts.find((x) => x.id === a.id)!.balance, 799.75);
  assert.equal(snapshot.personalAccounts.find((x) => x.id === b.id)!.balance, 450.25);

  // Delete ONE leg -> deletes BOTH legs and restores BOTH balances to 1000 and 250
  await repo.deleteEntry(inLeg.id);

  snapshot = await repo.getWorkspaceData();
  assert.equal(
    snapshot.personalEntries.filter((e) => e.isTransfer).length,
    0
  );
  assert.equal(snapshot.personalAccounts.find((x) => x.id === a.id)!.balance, 1000);
  assert.equal(snapshot.personalAccounts.find((x) => x.id === b.id)!.balance, 250);
});

test('Storage Resilience: QuotaExceededError preserves prior state cleanly', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  const { account } = await repo.createAccount({
    name: 'Safe Account',
    category: 'bank',
    scope: 'personal',
    initialBalance: 100,
    visibleToFamily: false,
  });

  const quotaErr = new Error('Quota exceeded');
  quotaErr.name = 'QuotaExceededError';
  storage.failOnSetError = quotaErr;

  await assert.rejects(
    () =>
      repo.createEntry({
        accountId: account.id,
        type: 'deposit',
        amount: 50,
        date: '2026-12-07',
        note: 'Should fail atomically',
      }),
    /Browser local storage is full\. Delete old entries or sign in to save your ledger to the server\./
  );

  // State remains untouched (still €100 and only the 1 opening entry)
  const snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts[0].balance, 100);
  assert.equal(snapshot.personalEntries.length, 1);

  // Once storage recovers, writes succeed again
  storage.failOnSetError = null;
  await repo.createEntry({
    accountId: account.id,
    type: 'deposit',
    amount: 50,
    date: '2026-12-07',
    note: 'Succeeds now',
  });
  const afterRecovery = await repo.getWorkspaceData();
  assert.equal(afterRecovery.personalAccounts[0].balance, 150);
});

test('Storage Resilience: SecurityError degrades to in-memory fallback with full CRUD', async () => {
  const blockedStorage = new MemoryStorage();
  const secErr = new Error('The operation is insecure.');
  secErr.name = 'SecurityError';
  blockedStorage.failOnGetError = secErr;

  const repo = new LocalStorageRepository(blockedStorage);
  assert.equal(repo.isStorageDegraded, true);
  assert.equal(repo.hadCorruptedData, false);
  assert.equal(repo.getGuestSummary().isStorageDegraded, true);

  // Full CRUD still works in memory
  const { account } = await repo.createAccount({
    name: 'Ephemeral Wallet',
    category: 'cash',
    scope: 'personal',
    initialBalance: 42.5,
    visibleToFamily: false,
  });
  await repo.createEntry({
    accountId: account.id,
    type: 'withdrawal',
    amount: 2.5,
    date: '2026-12-08',
    note: 'Coffee',
  });
  const snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts.length, 1);
  assert.equal(snapshot.personalAccounts[0].balance, 40);
  assert.equal(snapshot.personalEntries.length, 2);

  // Also test globalThis.localStorage getter throwing SecurityError
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        const err = new Error('Blocked');
        err.name = 'SecurityError';
        throw err;
      },
    });
    const fallbackRepo = new LocalStorageRepository();
    assert.equal(fallbackRepo.isStorageDegraded, true);
    const { account: memAcc } = await fallbackRepo.createAccount({
      name: 'Fallback Account',
      category: 'bank',
      scope: 'personal',
      initialBalance: 10,
      visibleToFamily: false,
    });
    assert.equal(memAcc.balance, 10);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('Storage Resilience: Corrupted JSON and invalid schema recover cleanly without throwing', async () => {
  const storage = new MemoryStorage();
  storage.setItem(GUEST_STORAGE_KEY, '{not valid json!!!');

  const repo = new LocalStorageRepository(storage);
  assert.equal(repo.hadCorruptedData, true);
  assert.equal(repo.consumeCorruptedDataWarning(), true);
  assert.equal(repo.hadCorruptedData, false);
  assert.equal(repo.consumeCorruptedDataWarning(), false);
  assert.equal(repo.hasGuestData(), false);

  const snapshot = await repo.getWorkspaceData();
  assert.equal(snapshot.personalAccounts.length, 0);
  assert.equal(snapshot.personalEntries.length, 0);

  // Invalid schemaVersion also recovers cleanly on reloadFromStorage()
  storage.setItem(
    GUEST_STORAGE_KEY,
    JSON.stringify({ schemaVersion: 99, syncId: '12345678', updatedAt: '', accounts: [], entries: [] })
  );
  repo.reloadFromStorage();
  assert.equal(repo.hadCorruptedData, true);
  assert.equal(repo.consumeCorruptedDataWarning(), true);
  assert.equal(repo.hasGuestData(), false);
});

test('Sync Payload & Clear: stable syncId, exact normalized payload, and fresh syncId after clearGuestData', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  assert.equal(repo.hasGuestData(), false);
  assert.equal(repo.getSyncPayload(), null);
  assert.deepEqual(repo.getGuestSummary(), {
    accountCount: 0,
    entryCount: 0,
    subscriptionCount: 0,
    totalBalance: 0,
    isStorageDegraded: false,
  });

  const { account: a } = await repo.createAccount({
    name: 'Current EUR',
    category: 'bank',
    scope: 'personal',
    initialBalance: 300.1,
    visibleToFamily: false,
  });
  const { account: b } = await repo.createAccount({
    name: 'Cash Reserve',
    category: 'cash',
    scope: 'personal',
    initialBalance: 100.2,
    visibleToFamily: false,
  });
  await repo.createTransfer({
    fromAccountId: a.id,
    toAccountId: b.id,
    amount: 50,
    date: '2026-12-09',
    note: 'ATM',
  });

  assert.equal(repo.hasGuestData(), true);
  assert.deepEqual(repo.getGuestSummary(), {
    accountCount: 2,
    entryCount: 4,
    subscriptionCount: 0,
    totalBalance: 400.3,
    isStorageDegraded: false,
  });

  const payload1 = repo.getSyncPayload();
  assert.ok(payload1);
  assert.match(payload1.syncId, UUID_REGEX);
  assert.equal(payload1.accounts.length, 2);
  assert.equal(payload1.entries.length, 4);

  // Verify exact sync payload structure and accounting sum invariant
  const accById = new Map(payload1.accounts.map((acc) => [acc.clientId, acc]));
  for (const acc of payload1.accounts) {
    const sumCents: number = payload1.entries
      .filter((e) => e.accountClientId === acc.clientId)
      .reduce((sum: number, e) => {
        const cents = Math.round(e.amount * 100);
        return sum + (e.type === 'deposit' || e.type === 'transfer_in' ? cents : -cents);
      }, 0);
    assert.equal(sumCents, Math.round(acc.balance * 100));
  }
  assert.equal(accById.get(a.id)?.balance, 250.1);
  assert.equal(accById.get(b.id)?.balance, 150.2);

  // Non-transfer entries have empty transfer fields; transfer entries have linked UUIDs
  const transferEntries = payload1.entries.filter((e) => e.isTransfer);
  assert.equal(transferEntries.length, 2);
  assert.equal(transferEntries[0].transferGroupClientId, transferEntries[1].transferGroupClientId);
  const nonTransferEntries = payload1.entries.filter((e) => !e.isTransfer);
  assert.equal(nonTransferEntries.length, 2);
  for (const e of nonTransferEntries) {
    assert.equal(e.transferGroupClientId, '');
    assert.equal(e.counterpartyAccountClientId, '');
    assert.equal(e.counterpartyAccountName, '');
  }

  // Subsequent mutation preserves the exact same syncId
  await repo.createEntry({
    accountId: a.id,
    type: 'deposit',
    amount: 25,
    date: '2026-12-10',
    note: 'Refund',
  });
  const payload2 = repo.getSyncPayload();
  assert.ok(payload2);
  assert.equal(payload2.syncId, payload1.syncId);

  // Cross-tab reloadFromStorage picks up external writes to GUEST_STORAGE_KEY
  const tabBRepo = new LocalStorageRepository(storage);
  await tabBRepo.createEntry({
    accountId: b.id,
    type: 'withdrawal',
    amount: 10.2,
    date: '2026-12-11',
    note: 'Tab B spend',
  });
  repo.reloadFromStorage();
  assert.equal(repo.getGuestSummary().entryCount, 6);
  assert.equal(repo.getGuestSummary().totalBalance, 415.1);

  // Deleting source account leaves orphaned transfer leg with empty counterpartyAccountClientId
  await repo.deleteAccount(a.id);
  const orphanedPayload = repo.getSyncPayload();
  assert.ok(orphanedPayload);
  const orphanedTransfer = orphanedPayload.entries.find((e) => e.isTransfer);
  assert.ok(orphanedTransfer);
  assert.equal(orphanedTransfer.counterpartyAccountClientId, '');
  assert.equal(orphanedTransfer.counterpartyAccountName, 'Current EUR');

  // clearGuestData wipes GUEST_STORAGE_KEY and mints a fresh syncId for future records
  repo.clearGuestData();
  assert.equal(storage.getItem(GUEST_STORAGE_KEY), null);
  assert.equal(repo.hasGuestData(), false);
  assert.equal(repo.getSyncPayload(), null);

  await repo.createAccount({
    name: 'Fresh Session Account',
    category: 'bank',
    scope: 'personal',
    initialBalance: 10,
    visibleToFamily: false,
  });
  const payload3 = repo.getSyncPayload();
  assert.ok(payload3);
  assert.match(payload3.syncId, UUID_REGEX);
  assert.notEqual(payload3.syncId, payload1.syncId);
});

test('Guest Currency Preference: default, persistence, validation, degraded fallback, clearGuestData preservation, and cross-tab reload', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  // Defaults to '€'
  assert.equal(repo.getCurrencySymbol(), DEFAULT_CURRENCY_SYMBOL);
  assert.equal(repo.getCurrencySymbol(), '€');

  // Valid presets and trimmed custom symbols persist to GUEST_CURRENCY_STORAGE_KEY
  assert.equal(repo.setCurrencySymbol('$'), '$');
  assert.equal(repo.getCurrencySymbol(), '$');
  assert.equal(storage.getItem(GUEST_CURRENCY_STORAGE_KEY), '$');

  assert.equal(repo.setCurrencySymbol('  CHF  '), 'CHF');
  assert.equal(repo.getCurrencySymbol(), 'CHF');
  assert.equal(storage.getItem(GUEST_CURRENCY_STORAGE_KEY), 'CHF');

  // Re-instantiating from same storage reloads persisted symbol
  const repoReloaded = new LocalStorageRepository(storage);
  assert.equal(repoReloaded.getCurrencySymbol(), 'CHF');

  // Invalid symbols throw descriptive error and do not mutate stored preference
  for (const invalid of ['', '   ', '123', 'ABCDEF', '+$', '-$', '<$>', '€ $', 'a\\b']) {
    assert.throws(
      () => repo.setCurrencySymbol(invalid),
      /Currency symbol must be 1–5 valid non-numeric characters/i
    );
  }
  assert.equal(repo.getCurrencySymbol(), 'CHF');
  assert.equal(storage.getItem(GUEST_CURRENCY_STORAGE_KEY), 'CHF');

  // Survives clearGuestData() (clears accounts/entries only, preserves currency preference)
  await repo.createAccount({
    name: 'Temp Wallet',
    category: 'cash',
    scope: 'personal',
    initialBalance: 50,
    visibleToFamily: false,
  });
  repo.clearGuestData();
  assert.equal(storage.getItem(GUEST_STORAGE_KEY), null);
  assert.equal(storage.getItem(GUEST_CURRENCY_STORAGE_KEY), 'CHF');
  assert.equal(repo.getCurrencySymbol(), 'CHF');

  // Cross-tab reloadFromStorage picks up external currency update even when guest ledger is empty
  storage.setItem(GUEST_CURRENCY_STORAGE_KEY, '£');
  repo.reloadFromStorage();
  assert.equal(repo.getCurrencySymbol(), '£');

  // Corrupted/tampered currency key falls back silently to '€' without setting hadCorruptedData
  storage.setItem(GUEST_CURRENCY_STORAGE_KEY, '<script>');
  repo.reloadFromStorage();
  assert.equal(repo.getCurrencySymbol(), '€');
  assert.equal(repo.hadCorruptedData, false);

  // Degraded storage (SecurityError) allows in-memory currency switching without throwing
  const blockedStorage = new MemoryStorage();
  const secErr = new Error('The operation is insecure.');
  secErr.name = 'SecurityError';
  blockedStorage.failOnGetError = secErr;
  const degradedRepo = new LocalStorageRepository(blockedStorage);
  assert.equal(degradedRepo.isStorageDegraded, true);
  assert.equal(degradedRepo.getCurrencySymbol(), '€');
  assert.equal(degradedRepo.setCurrencySymbol('zł'), 'zł');
  assert.equal(degradedRepo.getCurrencySymbol(), 'zł');

  // Runtime SecurityError during setItem degrades cleanly and keeps in-memory symbol
  const failWriteStorage = new MemoryStorage();
  const runtimeDegradeRepo = new LocalStorageRepository(failWriteStorage);
  failWriteStorage.failOnSetError = secErr;
  assert.equal(runtimeDegradeRepo.setCurrencySymbol('CA$'), 'CA$');
  assert.equal(runtimeDegradeRepo.isStorageDegraded, true);
  assert.equal(runtimeDegradeRepo.getCurrencySymbol(), 'CA$');
});

test('Subscriptions CRUD, validation, family scope rejection, and one-off endDate enforcement', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  // Rejects family scope in Guest Mode
  await assert.rejects(
    () =>
      repo.createSubscription({
        name: 'Family Netflix',
        scope: 'family',
        kind: 'recurring',
        amount: 17.99,
        currencyCode: 'EUR',
        frequency: 'monthly',
        startDate: '2026-01-15',
        endDate: '2026-12-15',
      }),
    /Family workspaces/i
  );

  // Create recurring subscription
  const { subscription: spotify } = await repo.createSubscription({
    name: '  Spotify Premium  ',
    scope: 'personal',
    kind: 'recurring',
    amount: 10.99,
    currencyCode: 'usd',
    customFxRate: 0.92,
    frequency: 'monthly',
    startDate: '2026-01-15',
    endDate: '2026-12-15',
    websiteDomain: 'https://www.spotify.com/account',
    reminderDaysBefore: 5,
    note: 'Music streaming',
  });

  assert.match(spotify.id, UUID_REGEX);
  assert.equal(spotify.name, 'Spotify Premium');
  assert.equal(spotify.scope, 'personal');
  assert.equal(spotify.ownerId, GUEST_OWNER_ID);
  assert.equal(spotify.status, 'active');
  assert.equal(spotify.amount, 10.99);
  assert.equal(spotify.currencyCode, 'USD');
  assert.equal(spotify.customFxRate, 0.92);
  assert.equal(spotify.websiteDomain, 'spotify.com');
  assert.equal(spotify.reminderDaysBefore, 5);
  assert.deepEqual(spotify.overrides, []);

  // Create one_off subscription (endDate forced equal to startDate)
  const { subscription: domain } = await repo.createSubscription({
    name: 'Domain Renewal',
    scope: 'personal',
    kind: 'one_off',
    amount: 15,
    currencyCode: 'EUR',
    startDate: '2026-06-01',
    endDate: '2026-12-01',
  });

  assert.equal(domain.kind, 'one_off');
  assert.equal(domain.endDate, '2026-06-01');
  assert.equal(domain.frequency, undefined);

  // Subscriptions alone count as guest data
  assert.equal(repo.hasGuestData(), true);
  assert.equal(repo.getGuestSummary().subscriptionCount, 2);

  // Reload from storage preserves subscriptions
  const reloaded = new LocalStorageRepository(storage);
  const snapshot = await reloaded.getWorkspaceData();
  assert.equal(snapshot.personalSubscriptions.length, 2);
  assert.equal(snapshot.familySubscriptions.length, 0);

  // Delete subscription
  await repo.deleteSubscription(domain.id);
  const afterDelete = await repo.getWorkspaceData();
  assert.equal(afterDelete.personalSubscriptions.length, 1);
  await assert.rejects(() => repo.deleteSubscription('missing'), /Subscription not found/i);
});

test('Subscriptions scoped edits: this, this_and_future split with override re-parenting, and all', async () => {
  const storage = new MemoryStorage();
  const repo = new LocalStorageRepository(storage);

  const { subscription: sub } = await repo.createSubscription({
    name: 'Cloud Pro',
    scope: 'personal',
    kind: 'recurring',
    amount: 20,
    currencyCode: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-10',
    endDate: '2026-06-10',
    note: 'Base plan',
  });

  // 1. Edit 'this' occurrence (2026-02-10) -> creates modify override
  const { subscription: afterThis } = await repo.updateSubscription(sub.id, {
    editScope: 'this',
    occurrenceDate: '2026-02-10',
    startDate: '2026-02-12',
    amount: 25,
    note: 'February promo',
  });
  assert.equal(afterThis.overrides.length, 1);
  assert.equal(afterThis.overrides[0].originalDate, '2026-02-10');
  assert.equal(afterThis.overrides[0].action, 'modify');
  assert.equal(afterThis.overrides[0].overrideDate, '2026-02-12');
  assert.equal(afterThis.overrides[0].overrideAmount, 25);
  assert.equal(afterThis.overrides[0].overrideNote, 'February promo');

  // Add a skip override on a later date (2026-05-10) to verify re-parenting during split
  await repo.upsertSubscriptionOverride(sub.id, {
    originalDate: '2026-05-10',
    action: 'skip',
  });

  // 2. Edit 'this_and_future' at 2026-04-10 -> splits into prior (ends 2026-03-10) + new (starts 2026-04-10)
  const splitRes = await repo.updateSubscription(sub.id, {
    editScope: 'this_and_future',
    occurrenceDate: '2026-04-10',
    amount: 30,
    note: 'Price increase',
  });

  assert.ok(splitRes.splitSubscription);
  assert.equal(splitRes.subscription.endDate, '2026-03-10');
  assert.equal(splitRes.subscription.amount, 20);
  // Prior series keeps 2026-02-10 override only
  assert.equal(splitRes.subscription.overrides.length, 1);
  assert.equal(splitRes.subscription.overrides[0].originalDate, '2026-02-10');

  // Split series starts 2026-04-10, ends 2026-06-10, has new amount 30, and inherits 2026-05-10 override
  assert.equal(splitRes.splitSubscription.startDate, '2026-04-10');
  assert.equal(splitRes.splitSubscription.endDate, '2026-06-10');
  assert.equal(splitRes.splitSubscription.amount, 30);
  assert.equal(splitRes.splitSubscription.overrides.length, 1);
  assert.equal(splitRes.splitSubscription.overrides[0].originalDate, '2026-05-10');
  assert.equal(
    splitRes.splitSubscription.overrides[0].subscriptionId,
    splitRes.splitSubscription.id
  );

  // 3. Edit 'all' with clearOverrides: true clears overrides on split series
  const { subscription: clearedAll } = await repo.updateSubscription(splitRes.splitSubscription.id, {
    editScope: 'all',
    amount: 35,
    clearOverrides: true,
  });
  assert.equal(clearedAll.amount, 35);
  assert.equal(clearedAll.overrides.length, 0);
});

test('Subscriptions status transitions, skip/restore overrides, reminder days, legacy v1 load, and sync export', async () => {
  const storage = new MemoryStorage();

  // Legacy v1 envelope without `subscriptions` loads cleanly without corruption warning
  const legacyEnvelope = {
    schemaVersion: 1,
    syncId: '12345678-1234-4123-8123-1234567890ab',
    updatedAt: '2026-01-01T00:00:00.000Z',
    accounts: [],
    entries: [],
  };
  storage.setItem(GUEST_STORAGE_KEY, JSON.stringify(legacyEnvelope));

  const repo = new LocalStorageRepository(storage);
  assert.equal(repo.hadCorruptedData, false);
  assert.equal(repo.getDefaultReminderDays(), DEFAULT_REMINDER_DAYS);

  // Reminder days persistence & validation
  assert.equal(repo.setDefaultReminderDays(7), 7);
  assert.equal(storage.getItem(GUEST_REMINDER_DAYS_STORAGE_KEY), '7');
  assert.throws(() => repo.setDefaultReminderDays(-1), /between 0 and 60/i);
  assert.throws(() => repo.setDefaultReminderDays(61), /between 0 and 60/i);
  assert.equal(repo.getDefaultReminderDays(), 7);

  // Create subscription (subscriptions-only guest workspace with 0 accounts)
  const { subscription: gym } = await repo.createSubscription({
    name: 'Gym Membership',
    scope: 'personal',
    kind: 'recurring',
    amount: 45,
    currencyCode: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-01',
    endDate: '2026-12-01',
  });

  // Skip & restore override
  const { subscription: skipped } = await repo.upsertSubscriptionOverride(gym.id, {
    originalDate: '2026-03-01',
    action: 'skip',
  });
  assert.equal(skipped.overrides.length, 1);
  assert.equal(skipped.overrides[0].action, 'skip');

  const { subscription: restored } = await repo.deleteSubscriptionOverride(gym.id, '2026-03-01');
  assert.equal(restored.overrides.length, 0);

  // Pause & resume status
  const { subscription: paused } = await repo.updateSubscriptionStatus(gym.id, {
    status: 'paused',
    effectiveDate: '2026-04-01',
  });
  assert.equal(paused.status, 'paused');
  assert.equal(paused.statusChangedAt, '2026-04-01');

  const { subscription: resumed } = await repo.updateSubscriptionStatus(gym.id, {
    status: 'active',
  });
  assert.equal(resumed.status, 'active');
  assert.equal(resumed.statusChangedAt, undefined);

  // getSyncPayload exports subscriptions even with 0 accounts/entries
  const payload = repo.getSyncPayload();
  assert.ok(payload);
  assert.equal(payload.accounts.length, 0);
  assert.equal(payload.entries.length, 0);
  assert.equal(payload.subscriptions?.length, 1);
  assert.equal(payload.subscriptions?.[0].clientId, gym.id);
  assert.equal(payload.subscriptions?.[0].name, 'Gym Membership');

  // clearGuestData clears subscriptions but preserves defaultReminderDays
  repo.clearGuestData();
  assert.equal(repo.hasGuestData(), false);
  assert.equal(repo.getGuestSummary().subscriptionCount, 0);
  assert.equal(repo.getDefaultReminderDays(), 7);
  assert.equal(storage.getItem(GUEST_REMINDER_DAYS_STORAGE_KEY), '7');
});
