import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CURRENCY_PRESETS,
  type FxRatesSnapshot,
  type SubscriptionItem,
  type SubscriptionOverride,
} from '../types/finance.ts';
import {
  DEFAULT_FX_RATES_SNAPSHOT,
  STATIC_FALLBACK_FX_RATES,
  addDaysIso,
  addMonthsClamped,
  computeSplitBoundaries,
  convertToPrimaryCurrency,
  daysInMonth,
  diffCalendarDays,
  expandSubscriptionOccurrences,
  formatIsoDate,
  generateSeriesDates,
  getBrandMonogram,
  getCurrencySymbolForCode,
  getDueSoonReminders,
  getFaviconUrl,
  getMonthDateBounds,
  inferDomainFromName,
  isValidCalendarDate,
  parseIsoDate,
  resolvePrimaryCurrencyCode,
  sanitizeDomain,
  summarizeMonthOccurrences,
} from './subscriptions.ts';

function makeSubscription(overrides: Partial<SubscriptionItem> = {}): SubscriptionItem {
  return {
    id: 'sub_1',
    name: 'Spotify',
    scope: 'personal',
    ownerId: 'uid_1',
    familyId: '',
    kind: 'recurring',
    status: 'active',
    amount: 10.99,
    currencyCode: 'EUR',
    frequency: 'monthly',
    startDate: '2026-01-15',
    endDate: '2026-12-31',
    websiteDomain: 'spotify.com',
    note: 'Family plan',
    overrides: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeOverride(overrides: Partial<SubscriptionOverride> = {}): SubscriptionOverride {
  return {
    id: 'ov_1',
    subscriptionId: 'sub_1',
    originalDate: '2026-02-15',
    action: 'skip',
    createdAt: '2026-01-10T00:00:00.000Z',
    updatedAt: '2026-01-10T00:00:00.000Z',
    ...overrides,
  };
}

test('UTC date helpers validate calendar dates and avoid DST drift', () => {
  assert.deepEqual(parseIsoDate('2026-03-29'), { year: 2026, month: 3, day: 29 });
  assert.equal(parseIsoDate('2026-02-29'), null); // non-leap year
  assert.deepEqual(parseIsoDate('2028-02-29'), { year: 2028, month: 2, day: 29 }); // leap year
  assert.equal(parseIsoDate('2026-02-30'), null);
  assert.equal(parseIsoDate('2026-13-01'), null);
  assert.equal(parseIsoDate('2026-00-10'), null);
  assert.equal(parseIsoDate('not-a-date'), null);

  assert.equal(isValidCalendarDate('2026-01-31'), true);
  assert.equal(isValidCalendarDate('2026-04-31'), false);

  assert.equal(formatIsoDate(2026, 2, 5), '2026-02-05');
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2026, 4), 30);
  assert.equal(daysInMonth(2026, 12), 31);

  // Cross DST transition dates (EU/US)
  assert.equal(diffCalendarDays('2026-03-28', '2026-03-30'), 2);
  assert.equal(diffCalendarDays('2026-10-25', '2026-10-24'), -1);
  assert.equal(diffCalendarDays('2026-01-01', '2026-01-01'), 0);

  assert.equal(addDaysIso('2026-03-28', 7), '2026-04-04');
  assert.equal(addDaysIso('2028-02-28', 1), '2028-02-29');
  assert.equal(addDaysIso('2028-02-28', 2), '2028-03-01');

  assert.deepEqual(getMonthDateBounds(2026, 2), {
    start: '2026-02-01',
    end: '2026-02-28',
  });
  assert.deepEqual(getMonthDateBounds(2028, 2), {
    start: '2028-02-01',
    end: '2028-02-29',
  });
});

test('addMonthsClamped clamps month-end dates across standard and leap years', () => {
  assert.equal(addMonthsClamped('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsClamped('2026-01-31', 2), '2026-03-31');
  assert.equal(addMonthsClamped('2026-01-31', 3), '2026-04-30');
  assert.equal(addMonthsClamped('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonthsClamped('2028-01-31', 2), '2028-03-31');
  assert.equal(addMonthsClamped('2028-02-29', 12), '2029-02-28');
  assert.equal(addMonthsClamped('2028-02-29', 48), '2032-02-29');
});

test('generateSeriesDates supports all frequencies, custom units, one_off, and endDate bounds', () => {
  // one_off
  assert.deepEqual(
    generateSeriesDates({
      kind: 'one_off',
      startDate: '2026-05-10',
      endDate: '2026-05-10',
    }),
    ['2026-05-10']
  );

  // weekly (inclusive of exact endDate)
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'weekly',
      startDate: '2026-01-01',
      endDate: '2026-01-15',
    }),
    ['2026-01-01', '2026-01-08', '2026-01-15']
  );

  // weekly (exclusive when endDate is 1 day before next step)
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'weekly',
      startDate: '2026-01-01',
      endDate: '2026-01-14',
    }),
    ['2026-01-01', '2026-01-08']
  );

  // biweekly
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'biweekly',
      startDate: '2026-01-01',
      endDate: '2026-01-29',
    }),
    ['2026-01-01', '2026-01-15', '2026-01-29']
  );

  // monthly with month-end clamping
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'monthly',
      startDate: '2026-01-31',
      endDate: '2026-04-30',
    }),
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']
  );

  // quarterly
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'quarterly',
      startDate: '2026-01-31',
      endDate: '2026-10-31',
    }),
    ['2026-01-31', '2026-04-30', '2026-07-31', '2026-10-31']
  );

  // yearly across leap day
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'yearly',
      startDate: '2028-02-29',
      endDate: '2032-03-01',
    }),
    ['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']
  );

  // custom days
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'custom',
      customInterval: 10,
      customUnit: 'days',
      startDate: '2026-01-01',
      endDate: '2026-01-25',
    }),
    ['2026-01-01', '2026-01-11', '2026-01-21']
  );

  // custom weeks
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'custom',
      customInterval: 3,
      customUnit: 'weeks',
      startDate: '2026-01-01',
      endDate: '2026-02-15',
    }),
    ['2026-01-01', '2026-01-22', '2026-02-12']
  );

  // custom months
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'custom',
      customInterval: 2,
      customUnit: 'months',
      startDate: '2026-01-31',
      endDate: '2026-07-31',
    }),
    ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31']
  );

  // Invalid inputs return []
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'monthly',
      startDate: '2026-05-01',
      endDate: '2026-04-01',
    }),
    []
  );
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'monthly',
      startDate: '2026-02-30',
      endDate: '2026-05-01',
    }),
    []
  );
  assert.deepEqual(
    generateSeriesDates({
      kind: 'recurring',
      frequency: 'custom',
      customInterval: 0,
      customUnit: 'days',
      startDate: '2026-01-01',
      endDate: '2026-02-01',
    }),
    []
  );
});

test('expandSubscriptionOccurrences applies skip and modify overrides including cross-month moves', () => {
  const sub = makeSubscription({
    id: 'sub_override',
    amount: 20,
    note: 'Default note',
    startDate: '2026-01-28',
    endDate: '2026-04-30',
    overrides: [
      makeOverride({
        id: 'ov_skip',
        subscriptionId: 'sub_override',
        originalDate: '2026-02-28',
        action: 'skip',
      }),
      makeOverride({
        id: 'ov_move_in',
        subscriptionId: 'sub_override',
        originalDate: '2026-01-28',
        action: 'modify',
        overrideDate: '2026-02-03',
        overrideAmount: 25.5,
        overrideNote: 'Moved to Feb',
      }),
      makeOverride({
        id: 'ov_move_out',
        subscriptionId: 'sub_override',
        originalDate: '2026-03-28',
        action: 'modify',
        overrideDate: '2026-04-02',
      }),
    ],
  });

  // February window: Jan 28 moved IN to Feb 3; Feb 28 skipped (excluded by default)
  const feb = expandSubscriptionOccurrences([sub], {
    rangeStart: '2026-02-01',
    rangeEnd: '2026-02-28',
    todayDate: '2026-02-01',
    primaryCurrencyCode: 'EUR',
    fxRates: DEFAULT_FX_RATES_SNAPSHOT,
    defaultReminderDays: 3,
  });

  assert.equal(feb.length, 1);
  assert.equal(feb[0].originalDate, '2026-01-28');
  assert.equal(feb[0].effectiveDate, '2026-02-03');
  assert.equal(feb[0].amount, 25.5);
  assert.equal(feb[0].note, 'Moved to Feb');
  assert.equal(feb[0].isOverridden, true);
  assert.equal(feb[0].isMoved, true);
  assert.equal(feb[0].isSkipped, false);
  assert.equal(feb[0].reminderDue, true);
  assert.equal(feb[0].daysUntilDue, 2);

  // With includeSkipped: true, Feb 28 appears marked skipped and reminderDue=false
  const febWithSkipped = expandSubscriptionOccurrences([sub], {
    rangeStart: '2026-02-01',
    rangeEnd: '2026-02-28',
    todayDate: '2026-02-27',
    primaryCurrencyCode: 'EUR',
    fxRates: DEFAULT_FX_RATES_SNAPSHOT,
    defaultReminderDays: 3,
    includeSkipped: true,
  });
  assert.equal(febWithSkipped.length, 2);
  const skippedOcc = febWithSkipped.find((o) => o.originalDate === '2026-02-28');
  assert.ok(skippedOcc);
  assert.equal(skippedOcc.isSkipped, true);
  assert.equal(skippedOcc.reminderDue, false);

  // March window: Mar 28 moved OUT to Apr 2 -> 0 occurrences in March
  const mar = expandSubscriptionOccurrences([sub], {
    rangeStart: '2026-03-01',
    rangeEnd: '2026-03-31',
    todayDate: '2026-03-01',
    primaryCurrencyCode: 'EUR',
    fxRates: DEFAULT_FX_RATES_SNAPSHOT,
    defaultReminderDays: 3,
  });
  assert.equal(mar.length, 0);

  // April window: contains both Mar 28 (moved to Apr 2) and Apr 28
  const apr = expandSubscriptionOccurrences([sub], {
    rangeStart: '2026-04-01',
    rangeEnd: '2026-04-30',
    todayDate: '2026-04-01',
    primaryCurrencyCode: 'EUR',
    fxRates: DEFAULT_FX_RATES_SNAPSHOT,
    defaultReminderDays: 3,
  });
  assert.deepEqual(
    apr.map((o) => o.effectiveDate),
    ['2026-04-02', '2026-04-28']
  );
});

test('paused and cancelled subscriptions halt occurrences after statusChangedAt while preserving history', () => {
  const pausedSub = makeSubscription({
    id: 'sub_paused',
    status: 'paused',
    statusChangedAt: '2026-02-15',
    startDate: '2026-01-15',
    endDate: '2026-06-15',
  });

  const cancelledSub = makeSubscription({
    id: 'sub_cancelled',
    status: 'cancelled',
    statusChangedAt: '2026-02-10',
    startDate: '2026-01-15',
    endDate: '2026-06-15',
  });

  const occs = expandSubscriptionOccurrences([pausedSub, cancelledSub], {
    rangeStart: '2026-01-01',
    rangeEnd: '2026-06-30',
    todayDate: '2026-02-15',
    primaryCurrencyCode: 'EUR',
    fxRates: DEFAULT_FX_RATES_SNAPSHOT,
    defaultReminderDays: 3,
  });

  // pausedSub has Jan 15 & Feb 15 (on statusChangedAt), NOT Mar 15+
  assert.deepEqual(
    occs.filter((o) => o.subscriptionId === 'sub_paused').map((o) => o.originalDate),
    ['2026-01-15', '2026-02-15']
  );
  // cancelledSub has Jan 15 only (Feb 15 > Feb 10)
  assert.deepEqual(
    occs.filter((o) => o.subscriptionId === 'sub_cancelled').map((o) => o.originalDate),
    ['2026-01-15']
  );
  // Neither triggers reminders
  assert.equal(
    occs.some((o) => o.reminderDue),
    false
  );
});

test('expandSubscriptionOccurrences sorts deterministically by date asc, amount desc, createdAt asc, id asc', () => {
  const s1 = makeSubscription({
    id: 'sub_b',
    amount: 10,
    startDate: '2026-03-10',
    endDate: '2026-03-10',
    kind: 'one_off',
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const s2 = makeSubscription({
    id: 'sub_a',
    amount: 10,
    startDate: '2026-03-10',
    endDate: '2026-03-10',
    kind: 'one_off',
    createdAt: '2026-01-01T00:00:00.000Z',
  });
  const s3 = makeSubscription({
    id: 'sub_c',
    amount: 50,
    startDate: '2026-03-10',
    endDate: '2026-03-10',
    kind: 'one_off',
    createdAt: '2026-01-05T00:00:00.000Z',
  });
  const s4 = makeSubscription({
    id: 'sub_d',
    amount: 5,
    startDate: '2026-03-05',
    endDate: '2026-03-05',
    kind: 'one_off',
    createdAt: '2026-01-02T00:00:00.000Z',
  });

  const occs = expandSubscriptionOccurrences([s1, s2, s3, s4], {
    rangeStart: '2026-03-01',
    rangeEnd: '2026-03-31',
    todayDate: '2026-03-01',
    primaryCurrencyCode: 'EUR',
    fxRates: DEFAULT_FX_RATES_SNAPSHOT,
    defaultReminderDays: 3,
  });

  assert.deepEqual(
    occs.map((o) => o.subscriptionId),
    ['sub_d', 'sub_c', 'sub_a', 'sub_b']
  );
});

test('computeSplitBoundaries handles first occurrence, middle occurrence, and invalid date', () => {
  const series = {
    kind: 'recurring' as const,
    frequency: 'monthly' as const,
    startDate: '2026-01-31',
    endDate: '2026-05-31',
  };

  assert.deepEqual(computeSplitBoundaries(series, '2026-01-31'), {
    isFirstOccurrence: true,
    previousOccurrenceDate: null,
    isValidTarget: true,
  });

  assert.deepEqual(computeSplitBoundaries(series, '2026-03-31'), {
    isFirstOccurrence: false,
    previousOccurrenceDate: '2026-02-28',
    isValidTarget: true,
  });

  assert.deepEqual(computeSplitBoundaries(series, '2026-03-15'), {
    isFirstOccurrence: false,
    previousOccurrenceDate: null,
    isValidTarget: false,
  });
});

test('currency normalization, custom FX override, and summarizeMonthOccurrences cent precision', () => {
  // All 14 presets are present in STATIC_FALLBACK_FX_RATES
  for (const preset of CURRENCY_PRESETS) {
    assert.ok(
      typeof STATIC_FALLBACK_FX_RATES[preset.code] === 'number' &&
        STATIC_FALLBACK_FX_RATES[preset.code] > 0,
      `Missing fallback rate for ${preset.code}`
    );
  }

  assert.equal(resolvePrimaryCurrencyCode('€'), 'EUR');
  assert.equal(resolvePrimaryCurrencyCode('$'), 'USD');
  assert.equal(resolvePrimaryCurrencyCode('£'), 'GBP');
  assert.equal(resolvePrimaryCurrencyCode('CHF'), 'CHF');
  assert.equal(resolvePrimaryCurrencyCode('usd'), 'USD');
  assert.equal(resolvePrimaryCurrencyCode('???'), 'EUR');

  assert.equal(getCurrencySymbolForCode('EUR'), '€');
  assert.equal(getCurrencySymbolForCode('usd'), '$');
  assert.equal(getCurrencySymbolForCode('XYZ'), 'XYZ');

  const fx: FxRatesSnapshot = {
    base: 'EUR',
    rates: { EUR: 1, USD: 1.2, GBP: 0.8 },
    updatedAt: '2026-01-01T00:00:00.000Z',
    source: 'live',
  };

  // Same currency
  assert.equal(convertToPrimaryCurrency(19.99, 'EUR', 'EUR', fx), 19.99);
  // USD -> EUR: 12 / 1.2 * 1 = 10
  assert.equal(convertToPrimaryCurrency(12, 'USD', 'EUR', fx), 10);
  // GBP -> USD: 8 / 0.8 * 1.2 = 12
  assert.equal(convertToPrimaryCurrency(8, 'GBP', 'USD', fx), 12);
  // Custom FX rate overrides live table
  assert.equal(convertToPrimaryCurrency(10, 'USD', 'EUR', fx, 0.95), 9.5);
  // Unknown currency falls back to original amount
  assert.equal(convertToPrimaryCurrency(42.5, 'ZZZ', 'EUR', fx), 42.5);

  // Cent precision in summarizeMonthOccurrences (0.1 + 0.2 = 0.30, excludes skipped)
  const s1 = makeSubscription({
    id: 'sub_eur_1',
    kind: 'one_off',
    amount: 0.1,
    currencyCode: 'EUR',
    startDate: '2026-05-01',
    endDate: '2026-05-01',
  });
  const s2 = makeSubscription({
    id: 'sub_eur_2',
    kind: 'one_off',
    amount: 0.2,
    currencyCode: 'EUR',
    startDate: '2026-05-02',
    endDate: '2026-05-02',
  });
  const s3 = makeSubscription({
    id: 'sub_usd',
    kind: 'one_off',
    amount: 12,
    currencyCode: 'USD',
    startDate: '2026-05-03',
    endDate: '2026-05-03',
  });
  const sSkipped = makeSubscription({
    id: 'sub_skip',
    kind: 'one_off',
    amount: 99,
    currencyCode: 'EUR',
    startDate: '2026-05-04',
    endDate: '2026-05-04',
    overrides: [
      makeOverride({
        subscriptionId: 'sub_skip',
        originalDate: '2026-05-04',
        action: 'skip',
      }),
    ],
  });

  const occs = expandSubscriptionOccurrences([s1, s2, s3, sSkipped], {
    rangeStart: '2026-05-01',
    rangeEnd: '2026-05-31',
    todayDate: '2026-05-01',
    primaryCurrencyCode: 'EUR',
    fxRates: fx,
    defaultReminderDays: 3,
    includeSkipped: true,
  });

  const summary = summarizeMonthOccurrences(occs);
  assert.equal(summary.count, 3);
  assert.equal(summary.totalPrimary, 10.3);
  assert.deepEqual(summary.byCurrency, [
    { currencyCode: 'USD', originalTotal: 12, primaryTotal: 10, count: 1 },
    { currencyCode: 'EUR', originalTotal: 0.3, primaryTotal: 0.3, count: 2 },
  ]);
});

test('domain sanitization, inference, favicon URL, and brand monogram', () => {
  // Sanitization
  assert.equal(sanitizeDomain('https://www.Spotify.com/us/premium?ref=1#top'), 'spotify.com');
  assert.equal(sanitizeDomain('http://app.linear.app:8080/team'), 'app.linear.app');
  assert.equal(sanitizeDomain('  notion.so  '), 'notion.so');
  assert.equal(sanitizeDomain('javascript:alert(1)'), '');
  assert.equal(sanitizeDomain('ftp://example.com'), '');
  assert.equal(sanitizeDomain('not a domain'), '');
  assert.equal(sanitizeDomain('localhost'), '');
  assert.equal(sanitizeDomain(''), '');
  assert.equal(sanitizeDomain(`${'a'.repeat(120)}.com`), '');

  // Inference
  assert.equal(inferDomainFromName('Spotify Duo'), 'spotify.com');
  assert.equal(inferDomainFromName('Google One 2TB'), 'one.google.com');
  assert.equal(inferDomainFromName('Amazon Prime'), 'primevideo.com');
  assert.equal(inferDomainFromName('ChatGPT Plus'), 'openai.com');
  assert.equal(inferDomainFromName('Claude Pro'), 'anthropic.com');
  assert.equal(inferDomainFromName('Disney+ Annual'), 'disneyplus.com');
  assert.equal(inferDomainFromName('Local Gym Membership'), '');

  // Favicon URL
  assert.equal(
    getFaviconUrl('https://www.github.com/settings'),
    'https://www.google.com/s2/favicons?domain=github.com&sz=64'
  );
  assert.equal(getFaviconUrl('javascript:alert(1)'), null);

  // Monogram determinism
  const m1 = getBrandMonogram('Local Gym');
  const m2 = getBrandMonogram('local gym');
  assert.equal(m1.initials, 'LG');
  assert.equal(m1.bgHex, m2.bgHex);
  assert.equal(m1.textHex, m2.textHex);
  assert.equal(getBrandMonogram('Netflix').initials, 'NE');
  assert.equal(getBrandMonogram('').initials, '?');
});

test('getDueSoonReminders filters by per-item or default lead time and sorts deterministically', () => {
  const dueToday = makeSubscription({
    id: 'sub_today',
    name: 'Due Today',
    kind: 'one_off',
    amount: 15,
    startDate: '2026-06-10',
    endDate: '2026-06-10',
    reminderDaysBefore: 0,
  });
  const dueIn2Default = makeSubscription({
    id: 'sub_2days_high',
    name: 'Due In 2 High',
    kind: 'one_off',
    amount: 40,
    startDate: '2026-06-12',
    endDate: '2026-06-12',
  });
  const dueIn2Lower = makeSubscription({
    id: 'sub_2days_low',
    name: 'Due In 2 Low',
    kind: 'one_off',
    amount: 10,
    startDate: '2026-06-12',
    endDate: '2026-06-12',
  });
  const dueIn10Custom = makeSubscription({
    id: 'sub_10days_custom',
    name: 'Annual Rent Insurance',
    kind: 'one_off',
    amount: 200,
    startDate: '2026-06-20',
    endDate: '2026-06-20',
    reminderDaysBefore: 14,
  });
  const outsideLead = makeSubscription({
    id: 'sub_outside',
    name: 'Outside Default Lead',
    kind: 'one_off',
    amount: 50,
    startDate: '2026-06-15',
    endDate: '2026-06-15',
  });
  const skippedSub = makeSubscription({
    id: 'sub_skipped',
    name: 'Skipped',
    kind: 'one_off',
    amount: 30,
    startDate: '2026-06-11',
    endDate: '2026-06-11',
    overrides: [
      makeOverride({
        subscriptionId: 'sub_skipped',
        originalDate: '2026-06-11',
        action: 'skip',
      }),
    ],
  });
  const pausedSub = makeSubscription({
    id: 'sub_paused',
    name: 'Paused',
    kind: 'one_off',
    status: 'paused',
    statusChangedAt: '2026-06-12',
    amount: 30,
    startDate: '2026-06-11',
    endDate: '2026-06-11',
  });

  const reminders = getDueSoonReminders(
    [
      outsideLead,
      dueIn10Custom,
      dueIn2Lower,
      dueIn2Default,
      dueToday,
      skippedSub,
      pausedSub,
    ],
    {
      todayDate: '2026-06-10',
      primaryCurrencyCode: 'EUR',
      fxRates: DEFAULT_FX_RATES_SNAPSHOT,
      defaultReminderDays: 3,
    }
  );

  assert.deepEqual(
    reminders.map((r) => ({ id: r.subscriptionId, days: r.daysUntilDue })),
    [
      { id: 'sub_today', days: 0 },
      { id: 'sub_2days_high', days: 2 },
      { id: 'sub_2days_low', days: 2 },
      { id: 'sub_10days_custom', days: 10 },
    ]
  );
});
