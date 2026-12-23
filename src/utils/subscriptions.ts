import {
  CURRENCY_PRESETS,
  type FxRatesSnapshot,
  type SubscriptionItem,
  type SubscriptionOccurrence,
  type SubscriptionOverride,
  VALIDATION_LIMITS,
} from '../types/finance.ts';
import { roundAmount } from './formatters.ts';

export const STATIC_FALLBACK_FX_RATES: Readonly<Record<string, number>> = {
  EUR: 1,
  USD: 1.08,
  GBP: 0.85,
  CHF: 0.94,
  JPY: 164,
  CAD: 1.48,
  AUD: 1.65,
  PLN: 4.3,
  SEK: 11.4,
  INR: 90.5,
  UAH: 44.5,
  TRY: 37.0,
  BRL: 6.2,
  KRW: 1490,
};

export const DEFAULT_FX_RATES_SNAPSHOT: FxRatesSnapshot = {
  base: 'EUR',
  rates: { ...STATIC_FALLBACK_FX_RATES },
  updatedAt: '2026-01-01T00:00:00.000Z',
  source: 'fallback',
};

const MS_PER_DAY = 86_400_000;
const MAX_SERIES_OCCURRENCES = 10_000;

export function parseIsoDate(
  dateStr: string
): { year: number; month: number; day: number } | null {
  if (typeof dateStr !== 'string' || !VALIDATION_LIMITS.DATE_PATTERN.test(dateStr)) {
    return null;
  }
  const year = Number(dateStr.slice(0, 4));
  const month = Number(dateStr.slice(5, 7));
  const day = Number(dateStr.slice(8, 10));
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function formatIsoDate(year: number, month: number, day: number): string {
  const y = String(year).padStart(4, '0');
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidCalendarDate(dateStr: string): boolean {
  return parseIsoDate(dateStr) !== null;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function diffCalendarDays(fromDate: string, toDate: string): number {
  const from = parseIsoDate(fromDate);
  const to = parseIsoDate(toDate);
  if (!from || !to) {
    return 0;
  }
  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  const diff = Math.round((toMs - fromMs) / MS_PER_DAY);
  return Object.is(diff, -0) ? 0 : diff;
}

export function addDaysIso(dateStr: string, days: number): string {
  const parsed = parseIsoDate(dateStr);
  if (!parsed) {
    return dateStr;
  }
  const utc = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days));
  return formatIsoDate(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

export function addMonthsClamped(anchorDate: string, monthsToAdd: number): string {
  const parsed = parseIsoDate(anchorDate);
  if (!parsed) {
    return anchorDate;
  }
  const totalMonths = parsed.year * 12 + (parsed.month - 1) + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  const targetDay = Math.min(parsed.day, daysInMonth(targetYear, targetMonth));
  return formatIsoDate(targetYear, targetMonth, targetDay);
}

export function getMonthDateBounds(
  year: number,
  month: number
): { start: string; end: string } {
  return {
    start: formatIsoDate(year, month, 1),
    end: formatIsoDate(year, month, daysInMonth(year, month)),
  };
}

export function generateSeriesDates(
  item: Pick<
    SubscriptionItem,
    'kind' | 'frequency' | 'customInterval' | 'customUnit' | 'startDate' | 'endDate'
  >
): string[] {
  if (
    !isValidCalendarDate(item.startDate) ||
    !isValidCalendarDate(item.endDate) ||
    item.endDate < item.startDate
  ) {
    return [];
  }

  if (item.kind === 'one_off') {
    return [item.startDate];
  }

  if (!item.frequency) {
    return [];
  }

  if (item.frequency === 'custom') {
    if (
      typeof item.customInterval !== 'number' ||
      !Number.isInteger(item.customInterval) ||
      item.customInterval < VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MIN ||
      item.customInterval > VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MAX ||
      (item.customUnit !== 'days' &&
        item.customUnit !== 'weeks' &&
        item.customUnit !== 'months')
    ) {
      return [];
    }
  }

  const dates: string[] = [];
  for (let k = 0; k < MAX_SERIES_OCCURRENCES; k++) {
    let nextDate: string;
    switch (item.frequency) {
      case 'weekly':
        nextDate = addDaysIso(item.startDate, k * 7);
        break;
      case 'biweekly':
        nextDate = addDaysIso(item.startDate, k * 14);
        break;
      case 'monthly':
        nextDate = addMonthsClamped(item.startDate, k);
        break;
      case 'quarterly':
        nextDate = addMonthsClamped(item.startDate, k * 3);
        break;
      case 'yearly':
        nextDate = addMonthsClamped(item.startDate, k * 12);
        break;
      case 'custom': {
        const interval = item.customInterval!;
        if (item.customUnit === 'days') {
          nextDate = addDaysIso(item.startDate, k * interval);
        } else if (item.customUnit === 'weeks') {
          nextDate = addDaysIso(item.startDate, k * interval * 7);
        } else {
          nextDate = addMonthsClamped(item.startDate, k * interval);
        }
        break;
      }
    }

    if (nextDate > item.endDate) {
      break;
    }
    dates.push(nextDate);
  }

  return dates;
}

export function expandSubscriptionOccurrences(
  items: SubscriptionItem[],
  options: {
    rangeStart: string;
    rangeEnd: string;
    todayDate: string;
    primaryCurrencyCode: string;
    fxRates: FxRatesSnapshot;
    defaultReminderDays: number;
    includeSkipped?: boolean;
  }
): SubscriptionOccurrence[] {
  const occurrences: SubscriptionOccurrence[] = [];

  for (const item of items) {
    const rawDates = generateSeriesDates(item);
    if (rawDates.length === 0) {
      continue;
    }

    const overrideMap = new Map<string, SubscriptionOverride>();
    for (const ov of item.overrides ?? []) {
      overrideMap.set(ov.originalDate, ov);
    }

    const cutoffDate =
      item.status === 'paused' || item.status === 'cancelled'
        ? item.statusChangedAt || options.todayDate
        : null;

    for (const originalDate of rawDates) {
      if (cutoffDate && originalDate > cutoffDate) {
        continue;
      }

      const override = overrideMap.get(originalDate);
      const isSkipped = override?.action === 'skip';
      if (isSkipped && !options.includeSkipped) {
        continue;
      }

      const isModified = override?.action === 'modify';
      const hasValidOverrideDate =
        isModified &&
        typeof override.overrideDate === 'string' &&
        isValidCalendarDate(override.overrideDate);

      const effectiveDate = hasValidOverrideDate
        ? override.overrideDate!
        : originalDate;

      if (effectiveDate < options.rangeStart || effectiveDate > options.rangeEnd) {
        continue;
      }

      const amount =
        isModified && override.overrideAmount !== undefined
          ? roundAmount(override.overrideAmount)
          : roundAmount(item.amount);

      const note =
        isModified && override.overrideNote !== undefined
          ? override.overrideNote
          : item.note;

      const normalizedAmount = convertToPrimaryCurrency(
        amount,
        item.currencyCode,
        options.primaryCurrencyCode,
        options.fxRates,
        item.customFxRate
      );

      const daysUntilDue = diffCalendarDays(options.todayDate, effectiveDate);
      const effectiveLeadDays = item.reminderDaysBefore ?? options.defaultReminderDays;
      const reminderDue =
        item.status === 'active' &&
        !isSkipped &&
        daysUntilDue >= 0 &&
        daysUntilDue <= effectiveLeadDays;

      occurrences.push({
        key: `${item.id}:${originalDate}`,
        subscriptionId: item.id,
        subscription: item,
        originalDate,
        effectiveDate,
        amount,
        currencyCode: item.currencyCode,
        normalizedAmount,
        note,
        isOverridden: Boolean(override),
        isMoved: Boolean(hasValidOverrideDate && override.overrideDate !== originalDate),
        isSkipped,
        reminderDue,
        daysUntilDue,
      });
    }
  }

  return occurrences.sort((a, b) => {
    const dateCmp = a.effectiveDate.localeCompare(b.effectiveDate);
    if (dateCmp !== 0) return dateCmp;
    const amtCmp = b.normalizedAmount - a.normalizedAmount;
    if (amtCmp !== 0) return amtCmp;
    const createdCmp = a.subscription.createdAt.localeCompare(b.subscription.createdAt);
    if (createdCmp !== 0) return createdCmp;
    return a.subscription.id.localeCompare(b.subscription.id);
  });
}

export function computeSplitBoundaries(
  item: Pick<
    SubscriptionItem,
    'kind' | 'frequency' | 'customInterval' | 'customUnit' | 'startDate' | 'endDate'
  >,
  targetOriginalDate: string
): {
  isFirstOccurrence: boolean;
  previousOccurrenceDate: string | null;
  isValidTarget: boolean;
} {
  const dates = generateSeriesDates(item);
  const idx = dates.indexOf(targetOriginalDate);
  if (idx === -1) {
    return {
      isFirstOccurrence: false,
      previousOccurrenceDate: null,
      isValidTarget: false,
    };
  }
  if (idx === 0) {
    return {
      isFirstOccurrence: true,
      previousOccurrenceDate: null,
      isValidTarget: true,
    };
  }
  return {
    isFirstOccurrence: false,
    previousOccurrenceDate: dates[idx - 1],
    isValidTarget: true,
  };
}

export function resolvePrimaryCurrencyCode(currencySymbol: string): string {
  const trimmed = currencySymbol.trim();
  if (!trimmed) {
    return 'EUR';
  }
  const bySymbol = CURRENCY_PRESETS.find((preset) => preset.symbol === trimmed);
  if (bySymbol) {
    return bySymbol.code;
  }
  const upper = trimmed.toUpperCase();
  const byCode = CURRENCY_PRESETS.find((preset) => preset.code === upper);
  if (byCode) {
    return byCode.code;
  }
  return 'EUR';
}

export function getCurrencySymbolForCode(currencyCode: string): string {
  const upper = currencyCode.trim().toUpperCase();
  const preset = CURRENCY_PRESETS.find((p) => p.code === upper);
  return preset ? preset.symbol : upper;
}

export function convertToPrimaryCurrency(
  amount: number,
  fromCode: string,
  primaryCode: string,
  fxRates: FxRatesSnapshot,
  customFxRate?: number
): number {
  const from = fromCode.trim().toUpperCase();
  const to = primaryCode.trim().toUpperCase();

  if (from === to) {
    return roundAmount(amount);
  }

  if (
    customFxRate !== undefined &&
    Number.isFinite(customFxRate) &&
    customFxRate > 0
  ) {
    return roundAmount(amount * customFxRate);
  }

  const fromRate = fxRates.rates[from] ?? STATIC_FALLBACK_FX_RATES[from];
  const toRate = fxRates.rates[to] ?? STATIC_FALLBACK_FX_RATES[to];

  if (
    typeof fromRate === 'number' &&
    Number.isFinite(fromRate) &&
    fromRate > 0 &&
    typeof toRate === 'number' &&
    Number.isFinite(toRate) &&
    toRate > 0
  ) {
    return roundAmount((amount / fromRate) * toRate);
  }

  return roundAmount(amount);
}

export function summarizeMonthOccurrences(occurrences: SubscriptionOccurrence[]): {
  totalPrimary: number;
  count: number;
  byCurrency: Array<{
    currencyCode: string;
    originalTotal: number;
    primaryTotal: number;
    count: number;
  }>;
} {
  let totalPrimaryCents = 0;
  let count = 0;
  const currencyMap = new Map<
    string,
    { originalCents: number; primaryCents: number; count: number }
  >();

  for (const occ of occurrences) {
    if (occ.isSkipped) {
      continue;
    }
    const originalCents = Math.round(occ.amount * 100);
    const primaryCents = Math.round(occ.normalizedAmount * 100);
    totalPrimaryCents += primaryCents;
    count += 1;

    const code = occ.currencyCode.toUpperCase();
    const bucket = currencyMap.get(code) ?? {
      originalCents: 0,
      primaryCents: 0,
      count: 0,
    };
    bucket.originalCents += originalCents;
    bucket.primaryCents += primaryCents;
    bucket.count += 1;
    currencyMap.set(code, bucket);
  }

  const byCurrency = Array.from(currencyMap.entries())
    .map(([currencyCode, bucket]) => ({
      currencyCode,
      originalTotal: roundAmount(bucket.originalCents / 100),
      primaryTotal: roundAmount(bucket.primaryCents / 100),
      count: bucket.count,
    }))
    .sort(
      (a, b) =>
        b.primaryTotal - a.primaryTotal || a.currencyCode.localeCompare(b.currencyCode)
    );

  return {
    totalPrimary: roundAmount(totalPrimaryCents / 100),
    count,
    byCurrency,
  };
}

export function sanitizeDomain(raw: string): string {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) {
    return '';
  }
  const withoutProtocol = trimmed.replace(/^https?:\/\//, '');
  const withoutWww = withoutProtocol.replace(/^www\./, '');
  const host = withoutWww.split(/[/?#:]/)[0] ?? '';

  if (
    !host ||
    host.length > VALIDATION_LIMITS.SUBSCRIPTION_DOMAIN_MAX_LENGTH ||
    !VALIDATION_LIMITS.SUBSCRIPTION_DOMAIN_PATTERN.test(host)
  ) {
    return '';
  }
  return host;
}

const KNOWN_SERVICE_DOMAINS: ReadonlyArray<readonly [string, string]> = [
  ['google one', 'one.google.com'],
  ['amazon prime', 'primevideo.com'],
  ['office 365', 'microsoft.com'],
  ['disney+', 'disneyplus.com'],
  ['spotify', 'spotify.com'],
  ['netflix', 'netflix.com'],
  ['figma', 'figma.com'],
  ['dropbox', 'dropbox.com'],
  ['notion', 'notion.so'],
  ['google', 'google.com'],
  ['icloud', 'icloud.com'],
  ['apple', 'apple.com'],
  ['chatgpt', 'openai.com'],
  ['openai', 'openai.com'],
  ['claude', 'anthropic.com'],
  ['anthropic', 'anthropic.com'],
  ['youtube', 'youtube.com'],
  ['amazon', 'amazon.com'],
  ['github', 'github.com'],
  ['adobe', 'adobe.com'],
  ['slack', 'slack.com'],
  ['1password', '1password.com'],
  ['disney', 'disneyplus.com'],
  ['hbo', 'max.com'],
  ['max', 'max.com'],
  ['hulu', 'hulu.com'],
  ['canva', 'canva.com'],
  ['linear', 'linear.app'],
  ['vercel', 'vercel.com'],
  ['cloudflare', 'cloudflare.com'],
  ['hetzner', 'hetzner.com'],
  ['digitalocean', 'digitalocean.com'],
  ['aws', 'aws.amazon.com'],
  ['microsoft', 'microsoft.com'],
  ['linkedin', 'linkedin.com'],
  ['audible', 'audible.com'],
  ['kindle', 'amazon.com'],
  ['playstation', 'playstation.com'],
  ['xbox', 'xbox.com'],
  ['nintendo', 'nintendo.com'],
  ['twitch', 'twitch.tv'],
  ['patreon', 'patreon.com'],
  ['substack', 'substack.com'],
  ['medium', 'medium.com'],
  ['nytimes', 'nytimes.com'],
  ['economist', 'economist.com'],
  ['strava', 'strava.com'],
  ['duolingo', 'duolingo.com'],
  ['headspace', 'headspace.com'],
  ['calm', 'calm.com'],
  ['proton', 'proton.me'],
  ['fastmail', 'fastmail.com'],
  ['nordvpn', 'nordvpn.com'],
  ['expressvpn', 'expressvpn.com'],
  ['tailscale', 'tailscale.com'],
];

export function inferDomainFromName(name: string): string {
  const normalized = name.trim().toLowerCase();
  if (!normalized) {
    return '';
  }
  for (const [keyword, domain] of KNOWN_SERVICE_DOMAINS) {
    if (normalized.includes(keyword)) {
      return domain;
    }
  }
  return '';
}

export function getFaviconUrl(domain: string): string | null {
  const clean = sanitizeDomain(domain);
  if (!clean) {
    return null;
  }
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(clean)}&sz=64`;
}

const MONOGRAM_PALETTE: ReadonlyArray<{ bgHex: string; textHex: string }> = [
  { bgHex: '#E6F4EC', textHex: '#0F5338' },
  { bgHex: '#FEF3C7', textHex: '#92400E' },
  { bgHex: '#E0E7FF', textHex: '#3730A3' },
  { bgHex: '#FCE7F3', textHex: '#9D174D' },
  { bgHex: '#E0F2FE', textHex: '#075985' },
  { bgHex: '#F3E8FF', textHex: '#6B21A8' },
  { bgHex: '#FFEDD5', textHex: '#9A3412' },
  { bgHex: '#F1F5F9', textHex: '#334155' },
];

export function getBrandMonogram(name: string): {
  initials: string;
  bgHex: string;
  textHex: string;
} {
  const trimmed = name.trim();
  const words = trimmed.split(/[\s\-_/]+/).filter(Boolean);
  let initials = '?';
  if (words.length >= 2) {
    initials = `${words[0][0]}${words[1][0]}`.toUpperCase();
  } else if (words.length === 1) {
    initials = words[0].slice(0, 2).toUpperCase();
  }

  let hash = 0;
  const lower = trimmed.toLowerCase();
  for (let i = 0; i < lower.length; i++) {
    hash = (hash * 31 + lower.charCodeAt(i)) >>> 0;
  }
  const swatch = MONOGRAM_PALETTE[hash % MONOGRAM_PALETTE.length];

  return {
    initials,
    bgHex: swatch.bgHex,
    textHex: swatch.textHex,
  };
}

export function getDueSoonReminders(
  items: SubscriptionItem[],
  options: {
    todayDate: string;
    primaryCurrencyCode: string;
    fxRates: FxRatesSnapshot;
    defaultReminderDays: number;
  }
): SubscriptionOccurrence[] {
  const rangeEnd = addDaysIso(
    options.todayDate,
    VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX
  );

  const expanded = expandSubscriptionOccurrences(items, {
    rangeStart: options.todayDate,
    rangeEnd,
    todayDate: options.todayDate,
    primaryCurrencyCode: options.primaryCurrencyCode,
    fxRates: options.fxRates,
    defaultReminderDays: options.defaultReminderDays,
    includeSkipped: false,
  });

  return expanded
    .filter((occ) => occ.reminderDue)
    .sort((a, b) => {
      const daysCmp = a.daysUntilDue - b.daysUntilDue;
      if (daysCmp !== 0) return daysCmp;
      const amtCmp = b.normalizedAmount - a.normalizedAmount;
      if (amtCmp !== 0) return amtCmp;
      const createdCmp = a.subscription.createdAt.localeCompare(b.subscription.createdAt);
      if (createdCmp !== 0) return createdCmp;
      return a.subscription.id.localeCompare(b.subscription.id);
    });
}
