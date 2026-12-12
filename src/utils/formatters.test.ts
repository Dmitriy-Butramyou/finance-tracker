import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeBalanceHistory,
  computeMonthlyGrowth,
  formatCompactCurrency,
  formatCurrency,
  getEntrySignedDelta,
  getTodayDateString,
  isValidCurrencySymbol,
  isValidEmail,
  normalizeCurrencySymbol,
  normalizeEmail,
  roundAmount,
} from './formatters.ts';
import {
  CURRENCY_PRESETS,
  DEFAULT_CURRENCY_SYMBOL,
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

test('roundAmount handles cent precision, non-finite inputs, and negative zero', () => {
  assert.equal(roundAmount(10.1 + 20.2), 30.3);
  assert.equal(roundAmount(NaN), 0);
  assert.equal(roundAmount(Infinity), 0);
  assert.equal(roundAmount(-Infinity), 0);
  assert.equal(Object.is(roundAmount(-0), 0), true);
  assert.equal(Object.is(roundAmount(-0.001), 0), true);
});

test('formatCurrency formats default €, glyph symbols, letter-ending symbols, signs, zero, and fallbacks', () => {
  // Default €
  assert.equal(formatCurrency(1234.5), '€1,234.50');
  assert.equal(formatCurrency(50, '€', true), '+€50.00');
  assert.equal(formatCurrency(-50, '€', true), '-€50.00');
  assert.equal(formatCurrency(0, '€', true), '€0.00');
  assert.equal(formatCurrency(-0, '€', true), '€0.00');
  assert.equal(formatCurrency(-0.001, '€', true), '€0.00');

  // Glyph-ending symbols stay tight before the value
  assert.equal(formatCurrency(1234.5, '$'), '$1,234.50');
  assert.equal(formatCurrency(50, '$', true), '+$50.00');
  assert.equal(formatCurrency(-50, '$', true), '-$50.00');
  assert.equal(formatCurrency(-0, '$', true), '$0.00');
  assert.equal(formatCurrency(99.9, '£'), '£99.90');
  assert.equal(formatCurrency(-12.34, '£'), '-£12.34');
  assert.equal(formatCurrency(50, 'CA$'), 'CA$50.00');
  assert.equal(formatCurrency(-50, 'CA$', true), '-CA$50.00');
  assert.equal(formatCurrency(50, 'CA$', true), '+CA$50.00');

  // Letter-ending symbols insert a space before the value
  assert.equal(formatCurrency(1234.5, 'CHF'), 'CHF 1,234.50');
  assert.equal(formatCurrency(-50, 'CHF', true), '-CHF 50.00');
  assert.equal(formatCurrency(50, 'CHF', true), '+CHF 50.00');
  assert.equal(formatCurrency(0, 'CHF', true), 'CHF 0.00');
  assert.equal(formatCurrency(100, 'zł'), 'zł 100.00');
  assert.equal(formatCurrency(-25.5, 'zł'), '-zł 25.50');

  // Invalid / empty symbols fall back to default €
  assert.equal(formatCurrency(42, ''), '€42.00');
  assert.equal(formatCurrency(42, '   '), '€42.00');
  assert.equal(formatCurrency(42, '123'), '€42.00');
  assert.equal(formatCurrency(42, '<script>'), '€42.00');
  assert.equal(formatCurrency(NaN, '$'), '$0.00');
});

test('formatCompactCurrency formats compact positive, negative, zero, and multi-char symbols', () => {
  assert.equal(formatCompactCurrency(12500), '€12.5K');
  assert.equal(formatCompactCurrency(-12500), '-€12.5K');
  assert.equal(formatCompactCurrency(0), '€0');
  assert.equal(formatCompactCurrency(-0), '€0');
  assert.equal(formatCompactCurrency(-12500, '$'), '-$12.5K');
  assert.equal(formatCompactCurrency(1500000, '$'), '$1.5M');
  assert.equal(formatCompactCurrency(12500, '£'), '£12.5K');
  assert.equal(formatCompactCurrency(12500, 'CA$'), 'CA$12.5K');
  assert.equal(formatCompactCurrency(12500, 'CHF'), 'CHF 12.5K');
  assert.equal(formatCompactCurrency(-12500, 'CHF'), '-CHF 12.5K');
  assert.equal(formatCompactCurrency(-12500, 'zł'), '-zł 12.5K');
  assert.equal(formatCompactCurrency(12500, '999'), '€12.5K');
  assert.equal(formatCompactCurrency(NaN, '$'), '$0');
});

test('isValidCurrencySymbol and normalizeCurrencySymbol validate presets, custom symbols, and reject invalid inputs', () => {
  // All curated presets must be valid and round-trip identically
  for (const preset of CURRENCY_PRESETS) {
    assert.equal(
      isValidCurrencySymbol(preset.symbol),
      true,
      `Expected preset symbol ${preset.symbol} (${preset.code}) to be valid`
    );
    assert.equal(normalizeCurrencySymbol(preset.symbol), preset.symbol);
  }

  // Valid custom 1-5 code-point symbols (including multi-byte / surrogate-pair Unicode)
  for (const validCustom of ['₪', '฿', 'CZK', 'HK$', 'ABCDE', '🪙', '🪙🪙🪙🪙🪙']) {
    assert.equal(isValidCurrencySymbol(validCustom), true, `Expected ${validCustom} to be valid`);
    assert.equal(normalizeCurrencySymbol(validCustom), validCustom);
  }

  // Surrounding whitespace is rejected by strict isValidCurrencySymbol but trimmed by normalizeCurrencySymbol
  assert.equal(isValidCurrencySymbol(' $ '), false);
  assert.equal(isValidCurrencySymbol(' CHF'), false);
  assert.equal(normalizeCurrencySymbol(' $ '), '$');
  assert.equal(normalizeCurrencySymbol(' CHF '), 'CHF');

  // Non-string values
  assert.equal(isValidCurrencySymbol(null), false);
  assert.equal(isValidCurrencySymbol(undefined), false);
  assert.equal(isValidCurrencySymbol(123), false);
  assert.equal(isValidCurrencySymbol({}), false);
  assert.equal(normalizeCurrencySymbol(null), DEFAULT_CURRENCY_SYMBOL);
  assert.equal(normalizeCurrencySymbol(undefined), DEFAULT_CURRENCY_SYMBOL);

  // Invalid strings: empty, whitespace, >5 code points, digits, signs, HTML/quotes/backslash, control chars
  const invalidSymbols = [
    '',
    '   ',
    '\t',
    'U SD',
    '€\n',
    'ABCDEF',
    '🪙🪙🪙🪙🪙🪙',
    '0',
    '123',
    'US1',
    '+',
    '-',
    '+$',
    '-€',
    '<',
    '>',
    '<script>',
    '"',
    "'",
    '`',
    '\\',
    '\u0000',
    '\u001F',
    '\u007F',
    '\u0085',
    '$\x07',
  ];

  for (const invalid of invalidSymbols) {
    assert.equal(
      isValidCurrencySymbol(invalid),
      false,
      `Expected ${JSON.stringify(invalid)} to be invalid`
    );
    assert.equal(
      normalizeCurrencySymbol(invalid),
      DEFAULT_CURRENCY_SYMBOL,
      `Expected ${JSON.stringify(invalid)} to normalize to ${DEFAULT_CURRENCY_SYMBOL}`
    );
  }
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
