import {
  type BalanceHistoryPoint,
  DEFAULT_CURRENCY_SYMBOL,
  type FinanceAccount,
  type LedgerEntry,
  type MonthlyGrowthPoint,
  type TimeRange,
  VALIDATION_LIMITS,
} from '../types/finance.ts';

const decimalFormatter = new Intl.NumberFormat('en-IE', {
  style: 'decimal',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const compactDecimalFormatter = new Intl.NumberFormat('en-IE', {
  style: 'decimal',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function isValidCurrencySymbol(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (trimmed !== value) return false;
  const codePointLen = Array.from(trimmed).length;
  return (
    codePointLen >= VALIDATION_LIMITS.CURRENCY_SYMBOL_MIN_LENGTH &&
    codePointLen <= VALIDATION_LIMITS.CURRENCY_SYMBOL_MAX_LENGTH &&
    VALIDATION_LIMITS.CURRENCY_SYMBOL_PATTERN.test(trimmed)
  );
}

export function normalizeCurrencySymbol(symbol?: string | null): string {
  if (typeof symbol !== 'string') return DEFAULT_CURRENCY_SYMBOL;
  const trimmed = symbol.trim();
  return isValidCurrencySymbol(trimmed) ? trimmed : DEFAULT_CURRENCY_SYMBOL;
}

function getCurrencyPrefix(symbol?: string | null): string {
  const safeSymbol = normalizeCurrencySymbol(symbol);
  // Add a space after letter-ending symbols (e.g. "CHF 1,234.50", "zł 50.00")
  // Keep tight prefix for glyph symbols (e.g. "€1,234.50", "$1,234.50", "CA$50.00")
  return /\p{L}$/u.test(safeSymbol) ? `${safeSymbol} ` : safeSymbol;
}

export function roundAmount(value: number): number {
  const rounded = Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function formatCurrency(
  amount: number,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL,
  showPlusSign = false
): string {
  const safe = roundAmount(amount);
  const prefix = getCurrencyPrefix(currencySymbol);
  const formattedAbs = `${prefix}${decimalFormatter.format(Math.abs(safe))}`;
  if (safe < 0) {
    return `-${formattedAbs}`;
  }
  if (showPlusSign && safe > 0) {
    return `+${formattedAbs}`;
  }
  return formattedAbs;
}

export function formatCompactCurrency(
  amount: number,
  currencySymbol: string = DEFAULT_CURRENCY_SYMBOL
): string {
  const safe = Number.isFinite(amount) ? (Object.is(amount, -0) ? 0 : amount) : 0;
  const prefix = getCurrencyPrefix(currencySymbol);
  const formattedAbs = `${prefix}${compactDecimalFormatter.format(Math.abs(safe))}`;
  return safe < 0 ? `-${formattedAbs}` : formattedAbs;
}

export function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateDisplay(dateStr: string): string {
  if (!VALIDATION_LIMITS.DATE_PATTERN.test(dateStr)) {
    return dateStr;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function generateSafeId(prefix = 'id'): string {
  const randomPart = Array.from(crypto.getRandomValues(new Uint8Array(8)))
    .map((b) => b.toString(36).padStart(2, '0'))
    .join('')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 12);
  return `${prefix}_${Date.now().toString(36)}_${randomPart}`;
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes)
    .map((b) => chars[b % chars.length])
    .join('');
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  return (
    normalized.length > 0 &&
    normalized.length <= VALIDATION_LIMITS.EMAIL_MAX_LENGTH &&
    VALIDATION_LIMITS.EMAIL_PATTERN.test(normalized)
  );
}

export function getEntrySignedDelta(entry: Pick<LedgerEntry, 'type' | 'amount'>): number {
  if (entry.type === 'deposit' || entry.type === 'transfer_in') {
    return roundAmount(Math.abs(entry.amount));
  }
  return roundAmount(-Math.abs(entry.amount));
}

/**
 * Computes the Total Balance Over Time curve for the filtered accounts & entries.
 * Reconstructs daily balance backward from the current live account sum so the
 * latest data point always equals the exact live balance.
 */
export function computeBalanceHistory(
  accounts: FinanceAccount[],
  entries: LedgerEntry[],
  range: TimeRange
): BalanceHistoryPoint[] {
  const currentTotal = roundAmount(accounts.reduce((sum, acc) => sum + acc.balance, 0));
  const todayStr = getTodayDateString();
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const todayDate = new Date(ty, tm - 1, td);

  let daysBack = 30;
  if (range === '1M') daysBack = 30;
  else if (range === '3M') daysBack = 90;
  else if (range === '1Y') daysBack = 365;
  else {
    // 'ALL': find earliest entry or account creation date, minimum 30 days
    let earliestStr = todayStr;
    for (const e of entries) {
      if (e.date && e.date < earliestStr) earliestStr = e.date;
    }
    for (const a of accounts) {
      const accDate = a.createdAt ? a.createdAt.slice(0, 10) : todayStr;
      if (accDate < earliestStr) earliestStr = accDate;
    }
    const [ey, em, ed] = earliestStr.split('-').map(Number);
    const earliestDate = new Date(ey, (em || 1) - 1, ed || 1);
    const diffDays = Math.ceil((todayDate.getTime() - earliestDate.getTime()) / (1000 * 60 * 60 * 24));
    daysBack = Math.min(Math.max(diffDays + 7, 30), 730);
  }

  // Group net delta by YYYY-MM-DD for entries belonging to the filtered accounts
  const validAccountIds = new Set(accounts.map((a) => a.id));
  const dailyDeltaMap = new Map<string, number>();

  for (const entry of entries) {
    if (!validAccountIds.has(entry.accountId)) continue;
    const delta = getEntrySignedDelta(entry);
    dailyDeltaMap.set(entry.date, roundAmount((dailyDeltaMap.get(entry.date) || 0) + delta));
  }

  // Include any future-dated entries so backward reconstruction from today is accurate
  let runningBalance = currentTotal;
  for (const [entryDate, delta] of dailyDeltaMap.entries()) {
    if (entryDate > todayStr) {
      runningBalance = roundAmount(runningBalance - delta);
    }
  }

  const dailyPoints: BalanceHistoryPoint[] = [];
  for (let i = 0; i <= daysBack; i++) {
    const d = new Date(todayDate);
    d.setDate(todayDate.getDate() - i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const dateKey = `${y}-${m}-${day}`;

    const label = d.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      ...(daysBack > 180 ? { year: '2-digit' } : {}),
    });

    dailyPoints.push({
      date: dateKey,
      label,
      balance: runningBalance,
    });

    const deltaForDay = dailyDeltaMap.get(dateKey) || 0;
    runningBalance = roundAmount(runningBalance - deltaForDay);
  }

  dailyPoints.reverse();

  // Downsample gently if more than 60 points while preserving start, end, and inflection dates
  if (dailyPoints.length > 60) {
    const step = Math.ceil(dailyPoints.length / 45);
    return dailyPoints.filter(
      (pt, idx) =>
        idx === 0 ||
        idx === dailyPoints.length - 1 ||
        idx % step === 0 ||
        dailyDeltaMap.has(pt.date)
    );
  }

  return dailyPoints;
}

/**
 * Computes Monthly Growth & Losses (Green/Red Bar chart showing net +/- per month).
 * Automatically excludes internal transfers (entry.isTransfer === true) so moving money
 * between accounts never looks like a loss or gain.
 */
export function computeMonthlyGrowth(
  accounts: FinanceAccount[],
  entries: LedgerEntry[],
  monthsCount = 6
): MonthlyGrowthPoint[] {
  const validAccountIds = new Set(accounts.map((a) => a.id));
  const now = new Date();
  const monthsMap = new Map<string, MonthlyGrowthPoint>();

  // Initialize last N months so the chart always has a continuous timeline
  for (let i = monthsCount - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const key = `${y}-${m}`;
    const label = d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });
    monthsMap.set(key, {
      monthKey: key,
      monthLabel: label,
      deposits: 0,
      withdrawals: 0,
      net: 0,
    });
  }

  for (const entry of entries) {
    // Strictly exclude internal/cross-workspace transfers
    if (entry.isTransfer || entry.type === 'transfer_in' || entry.type === 'transfer_out') {
      continue;
    }
    if (!validAccountIds.has(entry.accountId)) {
      continue;
    }
    const monthKey = entry.date.slice(0, 7);
    const bucket = monthsMap.get(monthKey);
    if (!bucket) {
      continue;
    }

    if (entry.type === 'deposit') {
      bucket.deposits = roundAmount(bucket.deposits + entry.amount);
    } else if (entry.type === 'withdrawal') {
      bucket.withdrawals = roundAmount(bucket.withdrawals + entry.amount);
    }
    bucket.net = roundAmount(bucket.deposits - bucket.withdrawals);
  }

  return Array.from(monthsMap.values()).sort((a, b) =>
    a.monthKey.localeCompare(b.monthKey)
  );
}
