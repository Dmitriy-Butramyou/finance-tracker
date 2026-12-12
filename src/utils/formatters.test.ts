import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBalanceHistory,
  computeMonthlyGrowth,
  formatEUR,
  getEntrySignedDelta,
  getTodayDateString,
  isValidEmail,
  normalizeEmail,
  roundEUR,
} from './formatters.ts';
import {
  type FinanceAccount,
  type LedgerEntry,
  VALIDATION_LIMITS,
} from '../types/finance.ts';

function makeAccount(overrides: Partial<FinanceAccount> = {}): FinanceAccount {
  return {
    id: 'acc_1',
    name: 'Main Bank',
    category: 'bank',
    scope: 'personal',
    ownerId: 'uid_1',
    familyId: '',
    balance: 1000,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeEntry(overrides: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    id: 'ent_1',
    accountId: 'acc_1',
    accountName: 'Main Bank',
    scope: 'personal',
    ownerId: 'uid_1',
    familyId: '',
    type: 'deposit',
    amount: 100,
    date: getTodayDateString(),
    note: '',
    isTransfer: false,
    transferGroupId: '',
    counterpartyAccountId: '',
    counterpartyAccountName: '',
    createdByUid: 'uid_1',
    createdByName: 'Alice',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('roundEUR and formatEUR handle cent precision and signs', () => {
  assert.equal(roundEUR(10.1 + 20.2), 30.3);
  assert.equal(roundEUR(NaN), 0);
  assert.equal(formatEUR(1234.5), '€1,234.50');
  assert.equal(formatEUR(50, true), '+€50.00');
  assert.equal(formatEUR(-50, true), '-€50.00');
  assert.equal(formatEUR(0, true), '€0.00');
});

test('getEntrySignedDelta computes signs correctly', () => {
  assert.equal(getEntrySignedDelta({ type: 'deposit', amount: 25.55 }), 25.55);
  assert.equal(getEntrySignedDelta({ type: 'transfer_in', amount: 100 }), 100);
  assert.equal(getEntrySignedDelta({ type: 'withdrawal', amount: 25.55 }), -25.55);
  assert.equal(getEntrySignedDelta({ type: 'transfer_out', amount: 100 }), -100);
});

test('computeBalanceHistory reconstructs historical balances accurately', () => {
  const today = getTodayDateString();
  const accounts = [makeAccount({ balance: 1500 })];
  const entries = [
    makeEntry({ id: 'e1', type: 'deposit', amount: 500, date: today }),
  ];

  const history = computeBalanceHistory(accounts, entries, '1M');
  assert.equal(history[history.length - 1].date, today);
  assert.equal(history[history.length - 1].balance, 1500);
  assert.equal(history[history.length - 2].balance, 1000);
});

test('computeMonthlyGrowth excludes transfers and ignores future months outside trailing window', () => {
  const today = getTodayDateString();
  const currentMonthKey = today.slice(0, 7);
  const accounts = [makeAccount({ id: 'acc_1', balance: 1000 })];
  const entries = [
    makeEntry({ id: 'e1', type: 'deposit', amount: 400, date: today }),
    makeEntry({ id: 'e2', type: 'withdrawal', amount: 150, date: today }),
    makeEntry({
      id: 'e3',
      type: 'transfer_out',
      amount: 999,
      isTransfer: true,
      transferGroupId: 'trf_1',
      counterpartyAccountId: 'acc_2',
      counterpartyAccountName: 'Savings',
      date: today,
    }),
    // Future-dated entry in year 2099 must not push recent months off the 6-month chart
    makeEntry({ id: 'e4', type: 'deposit', amount: 5000, date: '2099-05-01' }),
  ];

  const growth = computeMonthlyGrowth(accounts, entries, 6);
  assert.equal(growth.length, 6);
  const lastBucket = growth[growth.length - 1];
  assert.equal(lastBucket.monthKey, currentMonthKey);
  assert.equal(lastBucket.deposits, 400);
  assert.equal(lastBucket.withdrawals, 150);
  assert.equal(lastBucket.net, 250);
});

test('normalizeEmail trims surrounding whitespace and lowercases email addresses', () => {
  assert.equal(normalizeEmail('  Alice.Beaumont@Family.EU  '), 'alice.beaumont@family.eu');
  assert.equal(normalizeEmail('\tClara+Ledger@Sub.Domain.ORG\n'), 'clara+ledger@sub.domain.org');
  assert.equal(normalizeEmail('   '), '');
  assert.equal(normalizeEmail(''), '');
});

test('isValidEmail accepts valid formats and rejects malformed or oversized addresses', () => {
  assert.equal(isValidEmail('alice@domain.eu'), true);
  assert.equal(isValidEmail('  Alice+vault@mail.sub.domain.co.uk  '), true);
  assert.equal(isValidEmail('user_123-test@example.org'), true);

  // Exact upper boundary length (VALIDATION_LIMITS.EMAIL_MAX_LENGTH = 254)
  const suffix = '@domain.eu';
  const maxValid = `${'a'.repeat(VALIDATION_LIMITS.EMAIL_MAX_LENGTH - suffix.length)}${suffix}`;
  const tooLong = `${'a'.repeat(VALIDATION_LIMITS.EMAIL_MAX_LENGTH - suffix.length + 1)}${suffix}`;
  assert.equal(maxValid.length, VALIDATION_LIMITS.EMAIL_MAX_LENGTH);
  assert.equal(isValidEmail(maxValid), true);
  assert.equal(isValidEmail(tooLong), false);

  // Malformed addresses
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidEmail('   '), false);
  assert.equal(isValidEmail('alice.domain.eu'), false);
  assert.equal(isValidEmail('alice@localhost'), false);
  assert.equal(isValidEmail('alice @domain.eu'), false);
  assert.equal(isValidEmail('alice@do main.eu'), false);
  assert.equal(isValidEmail('alice@@domain.eu'), false);
  assert.equal(isValidEmail('@domain.eu'), false);
  assert.equal(isValidEmail('alice@'), false);
  assert.equal(isValidEmail('alice@.eu'), false);
  assert.equal(isValidEmail('alice@domain.'), false);
});
