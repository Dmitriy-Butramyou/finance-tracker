import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Info,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { GUEST_NOTIFIED_OCCURRENCES_KEY } from '../repositories/financeRepository';
import type {
  FxRatesSnapshot,
  SubscriptionItem,
  SubscriptionKind,
  SubscriptionOccurrence,
  SubscriptionStatus,
  WorkspaceView,
} from '../types/finance';
import { formatCurrency, getTodayDateString } from '../utils/formatters';
import {
  addDaysIso,
  daysInMonth,
  expandSubscriptionOccurrences,
  formatIsoDate,
  getCurrencySymbolForCode,
  getDueSoonReminders,
  getMonthDateBounds,
  parseIsoDate,
  resolvePrimaryCurrencyCode,
  summarizeMonthOccurrences,
} from '../utils/subscriptions';
import { BrandFaviconBadge } from './SubscriptionModals';

interface SubscriptionsViewProps {
  subscriptions: SubscriptionItem[];
  fxRates: FxRatesSnapshot;
  currencySymbol: string;
  defaultReminderDays: number;
  effectiveWorkspaceView: WorkspaceView;
  hasFamily: boolean;
  isGuestMode: boolean;
  onAddSubscription: (defaultStartDate?: string) => void;
  onEditSubscription: (subscription: SubscriptionItem, occurrence?: SubscriptionOccurrence) => void;
  onStatusChange: (subscription: SubscriptionItem, status: SubscriptionStatus) => Promise<void>;
  onSkipOccurrence: (occurrence: SubscriptionOccurrence) => Promise<void>;
  onRestoreOverride: (subscriptionId: string, originalDate: string) => Promise<void>;
  onSnoozeOccurrence: (occurrence: SubscriptionOccurrence) => void;
  onDeleteSubscription: (subscription: SubscriptionItem) => void;
  onOpenReminderSettings: () => void;
}

type SortMode = 'date' | 'amount_desc' | 'amount_asc' | 'name';
type KindFilter = 'all' | SubscriptionKind;
type StatusFilter = 'active' | 'paused' | 'cancelled' | 'all';

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

function formatMonthYear(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month - 1, 1));
  return d.toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function formatUpcomingRowDate(isoDate: string): string {
  const parsed = parseIsoDate(isoDate);
  if (!parsed) return isoDate;
  const d = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  return d.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function formatFrequencyBadge(sub: SubscriptionItem): string {
  if (sub.kind === 'one_off') return 'One-off';
  switch (sub.frequency) {
    case 'weekly':
      return 'Weekly';
    case 'biweekly':
      return 'Biweekly';
    case 'monthly':
      return 'Monthly';
    case 'quarterly':
      return 'Quarterly';
    case 'yearly':
      return 'Yearly';
    case 'custom':
      return `Every ${sub.customInterval ?? 1} ${sub.customUnit ?? 'months'}`;
    default:
      return 'Recurring';
  }
}

function formatOriginalAmount(amount: number, currencyCode: string): string {
  const sym = getCurrencySymbolForCode(currencyCode);
  return formatCurrency(amount, sym);
}

function loadNotifiedKeys(): string[] {
  try {
    const raw = window.localStorage.getItem(GUEST_NOTIFIED_OCCURRENCES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((k): k is string => typeof k === 'string')
      : [];
  } catch {
    return [];
  }
}

function saveNotifiedKeys(keys: string[]): void {
  try {
    const pruned = keys.slice(-200);
    window.localStorage.setItem(GUEST_NOTIFIED_OCCURRENCES_KEY, JSON.stringify(pruned));
  } catch {
    // Ignore storage quota/security errors for notification dedupe
  }
}

export const SubscriptionsView: React.FC<SubscriptionsViewProps> = ({
  subscriptions,
  fxRates,
  currencySymbol,
  defaultReminderDays,
  effectiveWorkspaceView,
  onAddSubscription,
  onEditSubscription,
  onStatusChange,
  onSkipOccurrence,
  onRestoreOverride,
  onSnoozeOccurrence,
  onDeleteSubscription,
  onOpenReminderSettings,
}) => {
  const todayDate = getTodayDateString();
  const todayParsed = parseIsoDate(todayDate) ?? { year: 2026, month: 1, day: 1 };

  const [viewYear, setViewYear] = useState(todayParsed.year);
  const [viewMonth, setViewMonth] = useState(todayParsed.month);
  const [selectedDate, setSelectedDate] = useState<string | null>(todayDate);
  const [fxInfoOpen, setFxInfoOpen] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Upcoming list sort & filters
  const [sortMode, setSortMode] = useState<SortMode>('date');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('active');
  const [currencyFilter, setCurrencyFilter] = useState<string>('ALL');

  const primaryCurrencyCode = useMemo(
    () => resolvePrimaryCurrencyCode(currencySymbol),
    [currencySymbol]
  );

  // Month bounds and expanded occurrences (including skipped so Day Detail can restore them)
  const monthBounds = useMemo(
    () => getMonthDateBounds(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const monthOccurrencesAll = useMemo(
    () =>
      expandSubscriptionOccurrences(subscriptions, {
        rangeStart: monthBounds.start,
        rangeEnd: monthBounds.end,
        todayDate,
        primaryCurrencyCode,
        fxRates,
        defaultReminderDays,
        includeSkipped: true,
      }),
    [
      subscriptions,
      monthBounds.start,
      monthBounds.end,
      todayDate,
      primaryCurrencyCode,
      fxRates,
      defaultReminderDays,
    ]
  );

  const monthSummary = useMemo(
    () => summarizeMonthOccurrences(monthOccurrencesAll),
    [monthOccurrencesAll]
  );

  // Group non-skipped occurrences by effectiveDate for calendar cells; keep all for Day Detail
  const activeByDate = useMemo(() => {
    const map = new Map<string, SubscriptionOccurrence[]>();
    for (const occ of monthOccurrencesAll) {
      if (occ.isSkipped) continue;
      const list = map.get(occ.effectiveDate) ?? [];
      list.push(occ);
      map.set(occ.effectiveDate, list);
    }
    return map;
  }, [monthOccurrencesAll]);

  const allByDate = useMemo(() => {
    const map = new Map<string, SubscriptionOccurrence[]>();
    for (const occ of monthOccurrencesAll) {
      const list = map.get(occ.effectiveDate) ?? [];
      list.push(occ);
      map.set(occ.effectiveDate, list);
    }
    return map;
  }, [monthOccurrencesAll]);

  // Due-soon advance reminders
  const dueSoonReminders = useMemo(
    () =>
      getDueSoonReminders(subscriptions, {
        todayDate,
        primaryCurrencyCode,
        fxRates,
        defaultReminderDays,
      }),
    [subscriptions, todayDate, primaryCurrencyCode, fxRates, defaultReminderDays]
  );

  // Deduplicated Web Notification API alerts when permission is granted
  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      window.Notification.permission !== 'granted' ||
      dueSoonReminders.length === 0
    ) {
      return;
    }

    const notified = loadNotifiedKeys();
    const notifiedSet = new Set(notified);
    let changed = false;

    for (const occ of dueSoonReminders) {
      if (notifiedSet.has(occ.key)) continue;
      try {
        const whenText =
          occ.daysUntilDue === 0
            ? 'due today'
            : occ.daysUntilDue === 1
            ? 'due tomorrow'
            : `due in ${occ.daysUntilDue} days`;
        new window.Notification(`FinTrack: ${occ.subscription.name} ${whenText}`, {
          body: `${formatOriginalAmount(occ.amount, occ.currencyCode)} on ${occ.effectiveDate}`,
          tag: occ.key,
        });
        notified.push(occ.key);
        notifiedSet.add(occ.key);
        changed = true;
      } catch {
        // Ignore browser notification runtime errors
      }
    }

    if (changed) {
      saveNotifiedKeys(notified);
    }
  }, [dueSoonReminders]);

  // Build Mon-Sun ISO calendar grid cells
  const calendarCells = useMemo(() => {
    const totalDays = daysInMonth(viewYear, viewMonth);
    const firstDowUtc = new Date(Date.UTC(viewYear, viewMonth - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
    const leadingBlanks = (firstDowUtc + 6) % 7; // Mon=0..Sun=6
    const cells: Array<{ isoDate: string; day: number } | null> = [];
    for (let i = 0; i < leadingBlanks; i++) {
      cells.push(null);
    }
    for (let day = 1; day <= totalDays; day++) {
      cells.push({ isoDate: formatIsoDate(viewYear, viewMonth, day), day });
    }
    while (cells.length % 7 !== 0) {
      cells.push(null);
    }
    return cells;
  }, [viewYear, viewMonth]);

  // Available currency codes across user's subscriptions
  const availableCurrencies = useMemo(() => {
    const set = new Set<string>();
    for (const sub of subscriptions) {
      set.add(sub.currencyCode.toUpperCase());
    }
    return Array.from(set).sort();
  }, [subscriptions]);

  // Reset currency filter if removed
  useEffect(() => {
    if (currencyFilter !== 'ALL' && !availableCurrencies.includes(currencyFilter)) {
      setCurrencyFilter('ALL');
    }
  }, [currencyFilter, availableCurrencies]);

  // Upcoming list occurrences (from today through 90 days ahead, or viewed month if later)
  const upcomingOccurrences = useMemo(() => {
    const rangeStart = monthBounds.start > todayDate ? monthBounds.start : todayDate;
    const ninetyDaysOut = addDaysIso(todayDate, 90);
    const rangeEnd = monthBounds.end > ninetyDaysOut ? monthBounds.end : ninetyDaysOut;

    const expanded = expandSubscriptionOccurrences(subscriptions, {
      rangeStart,
      rangeEnd,
      todayDate,
      primaryCurrencyCode,
      fxRates,
      defaultReminderDays,
      includeSkipped: false,
    });

    const filtered = expanded.filter((occ) => {
      if (kindFilter !== 'all' && occ.subscription.kind !== kindFilter) return false;
      if (statusFilter !== 'all' && occ.subscription.status !== statusFilter) return false;
      if (currencyFilter !== 'ALL' && occ.currencyCode.toUpperCase() !== currencyFilter) {
        return false;
      }
      return true;
    });

    const sorted = [...filtered];
    if (sortMode === 'amount_desc') {
      sorted.sort(
        (a, b) =>
          b.normalizedAmount - a.normalizedAmount ||
          a.effectiveDate.localeCompare(b.effectiveDate)
      );
    } else if (sortMode === 'amount_asc') {
      sorted.sort(
        (a, b) =>
          a.normalizedAmount - b.normalizedAmount ||
          a.effectiveDate.localeCompare(b.effectiveDate)
      );
    } else if (sortMode === 'name') {
      sorted.sort(
        (a, b) =>
          a.subscription.name.localeCompare(b.subscription.name) ||
          a.effectiveDate.localeCompare(b.effectiveDate)
      );
    }
    return sorted;
  }, [
    subscriptions,
    monthBounds.start,
    monthBounds.end,
    todayDate,
    primaryCurrencyCode,
    fxRates,
    defaultReminderDays,
    kindFilter,
    statusFilter,
    currencyFilter,
    sortMode,
  ]);

  // Paused / Cancelled subscriptions management list (so they remain accessible with no future occurrences)
  const inactiveSubscriptions = useMemo(() => {
    return subscriptions.filter((sub) => {
      if (sub.status === 'active') return false;
      if (kindFilter !== 'all' && sub.kind !== kindFilter) return false;
      if (statusFilter !== 'all' && sub.status !== statusFilter) return false;
      if (currencyFilter !== 'ALL' && sub.currencyCode.toUpperCase() !== currencyFilter) {
        return false;
      }
      return true;
    });
  }, [subscriptions, kindFilter, statusFilter, currencyFilter]);

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
    setSelectedDate(null);
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
    setSelectedDate(null);
  };

  const handleGoToday = () => {
    setViewYear(todayParsed.year);
    setViewMonth(todayParsed.month);
    setSelectedDate(todayDate);
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const selectedDayOccurrences = selectedDate ? allByDate.get(selectedDate) ?? [] : [];
  const monthLabel = formatMonthYear(viewYear, viewMonth);

  return (
    <div className="space-y-6">
      {/* 1. TOP SUMMARY HEADER */}
      <section className="bg-white border border-[#E5E0D8] p-6 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="relative">
          <div className="flex items-center gap-2 text-xs text-[#57534E] mb-1">
            <span>
              Due in <strong className="text-[#18181B] font-medium">{monthLabel}</strong>
            </span>
            <span className="text-[#E5E0D8]">·</span>
            <span className="capitalize">{effectiveWorkspaceView} View</span>
            <button
              type="button"
              onClick={() => setFxInfoOpen((open) => !open)}
              aria-expanded={fxInfoOpen}
              aria-label="Currency conversion details"
              className="inline-flex items-center justify-center text-[#57534E] hover:text-[#0F5338] cursor-pointer"
            >
              <Info className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-3xl sm:text-4xl font-semibold tabular-nums text-[#18181B] tracking-tight">
              {formatCurrency(monthSummary.totalPrimary, currencySymbol)}
            </h1>
            <span className="text-xs font-mono text-[#57534E]">
              {monthSummary.count} payment{monthSummary.count === 1 ? '' : 's'}
            </span>
          </div>

          {/* FX Info Popover */}
          {fxInfoOpen && (
            <div className="mt-3 p-4 bg-[#FAF8F5] border border-[#E5E0D8] text-xs text-[#18181B] max-w-md space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#18181B]">
                  Multi-Currency Total ({primaryCurrencyCode})
                </span>
                <button
                  type="button"
                  onClick={() => setFxInfoOpen(false)}
                  className="text-[#57534E] hover:text-[#18181B] cursor-pointer"
                  aria-label="Close conversion info"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[#57534E] leading-relaxed">
                Non-{primaryCurrencyCode} bills are normalized into {primaryCurrencyCode} using{' '}
                {fxRates.source === 'live' ? 'cached live ECB FX rates' : 'offline fallback rates'}{' '}
                (updated{' '}
                <span className="font-mono">
                  {fxRates.updatedAt.slice(0, 10)}
                </span>
                ), unless a custom FX rate is set on the item.
              </p>
              {monthSummary.byCurrency.length > 0 && (
                <div className="border-t border-[#E5E0D8] pt-2 space-y-1">
                  {monthSummary.byCurrency.map((bucket) => (
                    <div
                      key={bucket.currencyCode}
                      className="flex items-center justify-between font-mono text-[11px]"
                    >
                      <span className="text-[#57534E]">
                        {bucket.currencyCode} ({bucket.count})
                      </span>
                      <span className="tabular-nums text-[#18181B]">
                        {formatOriginalAmount(bucket.originalTotal, bucket.currencyCode)}
                        {bucket.currencyCode !== primaryCurrencyCode && (
                          <span className="text-[#57534E]">
                            {' '}
                            ≈ {formatCurrency(bucket.primaryTotal, currencySymbol)}
                          </span>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenReminderSettings}
            className="px-3.5 py-2 bg-[#FAF8F5] border border-[#E5E0D8] hover:bg-[#F3F0EA] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 text-[#0F5338]" />
            <span>Reminders ({defaultReminderDays}d)</span>
          </button>
          <button
            type="button"
            onClick={() => onAddSubscription(selectedDate ?? undefined)}
            className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Subscription</span>
          </button>
        </div>
      </section>

      {/* 2. IN-APP DUE-SOON REMINDER BANNER */}
      {dueSoonReminders.length > 0 && (
        <section className="bg-[#FEF3C7]/60 border border-[#D97706]/40 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#92400E]">
              <Bell className="w-4 h-4 shrink-0" />
              <span>
                {dueSoonReminders.length} Upcoming Bill
                {dueSoonReminders.length === 1 ? '' : 's'} Due Soon
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenReminderSettings}
              className="text-[11px] font-medium text-[#92400E] hover:underline cursor-pointer"
            >
              Adjust lead time
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {dueSoonReminders.slice(0, 6).map((occ) => {
              const isBusy = busyKey === `skip:${occ.key}`;
              const dueLabel =
                occ.daysUntilDue === 0
                  ? 'Due today'
                  : occ.daysUntilDue === 1
                  ? 'Due tomorrow'
                  : `Due in ${occ.daysUntilDue} days`;
              return (
                <div
                  key={occ.key}
                  className="bg-white border border-[#E5E0D8] px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <BrandFaviconBadge
                      name={occ.subscription.name}
                      domain={occ.subscription.websiteDomain}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#18181B] truncate">
                        {occ.subscription.name}
                      </div>
                      <div className="text-[11px] text-[#57534E] font-mono tabular-nums">
                        <span className="text-[#92400E] font-medium">{dueLabel}</span> ·{' '}
                        {formatOriginalAmount(occ.amount, occ.currencyCode)}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSnoozeOccurrence(occ)}
                      className="px-2 py-1 text-[11px] font-medium text-[#18181B] bg-[#FAF8F5] hover:bg-[#F3F0EA] border border-[#E5E0D8] cursor-pointer"
                    >
                      Snooze
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void runAction(`skip:${occ.key}`, () => onSkipOccurrence(occ))
                      }
                      className="px-2 py-1 text-[11px] font-medium text-[#57534E] hover:text-[#18181B] bg-white border border-[#E5E0D8] cursor-pointer disabled:opacity-50"
                    >
                      Skip
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 3. MONTHLY CALENDAR CARD + DAY DETAIL PANEL */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Calendar Card */}
        <div className="lg:col-span-8 bg-white border border-[#E5E0D8] overflow-hidden">
          {/* Subtle Editorial Top Binding Notch Accents */}
          <div className="flex items-center justify-around px-8 pt-2.5 pb-1 bg-[#FAF8F5] border-b border-[#E5E0D8]/60">
            {Array.from({ length: 7 }).map((_, idx) => (
              <span
                key={idx}
                className="w-2.5 h-1.5 rounded-full bg-[#E5E0D8]"
                aria-hidden="true"
              />
            ))}
          </div>

          {/* Month Navigation Header */}
          <div className="px-5 py-4 border-b border-[#E5E0D8] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#0F5338]" />
              <h2 className="font-display text-lg font-semibold text-[#18181B]">
                {monthLabel}
              </h2>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Previous month"
                className="p-1.5 border border-[#E5E0D8] bg-[#FAF8F5] hover:bg-[#F3F0EA] text-[#18181B] cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleGoToday}
                className="px-2.5 py-1.5 text-xs font-medium border border-[#E5E0D8] bg-[#FAF8F5] hover:bg-[#F3F0EA] text-[#18181B] cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next month"
                className="p-1.5 border border-[#E5E0D8] bg-[#FAF8F5] hover:bg-[#F3F0EA] text-[#18181B] cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mon-Sun Weekday Strip */}
          <div className="grid grid-cols-7 border-b border-[#E5E0D8] bg-[#FAF8F5]">
            {WEEKDAY_LABELS.map((dayName) => (
              <div
                key={dayName}
                className="py-2 text-center text-[11px] font-medium uppercase tracking-wider text-[#57534E]"
              >
                {dayName}
              </div>
            ))}
          </div>

          {/* Day Grid */}
          <div className="grid grid-cols-7 bg-[#E5E0D8] gap-px">
            {calendarCells.map((cell, idx) => {
              if (!cell) {
                return <div key={`blank-${idx}`} className="bg-[#FAF8F5]/60 min-h-[76px] sm:min-h-[88px]" />;
              }

              const dayItems = activeByDate.get(cell.isoDate) ?? [];
              const isToday = cell.isoDate === todayDate;
              const isSelected = cell.isoDate === selectedDate;
              const count = dayItems.length;

              return (
                <button
                  key={cell.isoDate}
                  type="button"
                  onClick={() => setSelectedDate(cell.isoDate)}
                  aria-label={`${cell.isoDate}, ${count} subscription${count === 1 ? '' : 's'}`}
                  className={`relative min-w-0 overflow-hidden bg-white hover:bg-[#FAF8F5] min-h-[76px] sm:min-h-[88px] p-1 sm:p-2 flex flex-col items-center justify-center transition-colors cursor-pointer focus:outline-none ${
                    isSelected
                      ? 'ring-2 ring-inset ring-[#0F5338] bg-[#FAF8F5]'
                      : isToday
                      ? 'ring-1 ring-inset ring-[#0F5338]/60'
                      : ''
                  }`}
                >
                  {/* 0 items */}
                  {count === 0 && (
                    <span
                      className={`text-xs font-mono tabular-nums ${
                        isToday
                          ? 'px-1.5 py-0.5 bg-[#0F5338] text-white font-semibold rounded'
                          : 'text-[#57534E]'
                      }`}
                    >
                      {cell.day}
                    </span>
                  )}

                  {/* 1 item: centered rounded-square favicon + bottom-right day pill */}
                  {count === 1 && (
                    <>
                      <BrandFaviconBadge
                        name={dayItems[0].subscription.name}
                        domain={dayItems[0].subscription.websiteDomain}
                        size="md"
                        className="mb-2 sm:mb-0 !w-8 !h-8 sm:!w-9 sm:!h-9"
                      />
                      <span
                        className={`absolute bottom-1 right-1 px-1.5 py-0.5 text-[10px] leading-none font-mono tabular-nums rounded ${
                          isToday
                            ? 'bg-[#0F5338] text-white font-semibold'
                            : 'bg-[#FAF8F5] text-[#57534E] border border-[#E5E0D8]'
                        }`}
                      >
                        {cell.day}
                      </span>
                    </>
                  )}

                  {/* 2 items: 2 compact favicons side-by-side + day pill */}
                  {count === 2 && (
                    <>
                      <div className="flex items-center justify-center -space-x-1.5 mb-2 sm:mb-0 max-w-full">
                        <BrandFaviconBadge
                          name={dayItems[0].subscription.name}
                          domain={dayItems[0].subscription.websiteDomain}
                          size="xs"
                          className="ring-2 ring-white sm:!w-7 sm:!h-7 sm:!text-[10px] sm:!rounded-md"
                        />
                        <BrandFaviconBadge
                          name={dayItems[1].subscription.name}
                          domain={dayItems[1].subscription.websiteDomain}
                          size="xs"
                          className="ring-2 ring-white sm:!w-7 sm:!h-7 sm:!text-[10px] sm:!rounded-md"
                        />
                      </div>
                      <span
                        className={`absolute bottom-1 right-1 px-1.5 py-0.5 text-[10px] leading-none font-mono tabular-nums rounded ${
                          isToday
                            ? 'bg-[#0F5338] text-white font-semibold'
                            : 'bg-[#FAF8F5] text-[#57534E] border border-[#E5E0D8]'
                        }`}
                      >
                        {cell.day}
                      </span>
                    </>
                  )}

                  {/* 3+ items: 2 compact favicons + +N overflow badge (stacked on mobile, inline on sm+) + day pill */}
                  {count >= 3 && (
                    <>
                      <div className="flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-0 sm:-space-x-1.5 mb-3 sm:mb-0 max-w-full">
                        <div className="flex items-center -space-x-1.5">
                          <BrandFaviconBadge
                            name={dayItems[0].subscription.name}
                            domain={dayItems[0].subscription.websiteDomain}
                            size="xs"
                            className="ring-2 ring-white sm:!w-7 sm:!h-7 sm:!text-[10px] sm:!rounded-md"
                          />
                          <BrandFaviconBadge
                            name={dayItems[1].subscription.name}
                            domain={dayItems[1].subscription.websiteDomain}
                            size="xs"
                            className="ring-2 ring-white sm:!w-7 sm:!h-7 sm:!text-[10px] sm:!rounded-md"
                          />
                        </div>
                        <span className="inline-flex items-center justify-center px-1.5 py-0.5 sm:px-0 sm:py-0 sm:w-6 sm:h-6 text-[9px] sm:text-[10px] leading-none font-mono font-semibold bg-[#18181B] text-white rounded sm:rounded-md ring-1 sm:ring-2 ring-white">
                          +{count - 2}
                        </span>
                      </div>
                      <span
                        className={`absolute bottom-1 right-1 px-1.5 py-0.5 text-[10px] leading-none font-mono tabular-nums rounded ${
                          isToday
                            ? 'bg-[#0F5338] text-white font-semibold'
                            : 'bg-[#FAF8F5] text-[#57534E] border border-[#E5E0D8]'
                        }`}
                      >
                        {cell.day}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* DAY DETAIL PANEL */}
        <aside className="lg:col-span-4 bg-white border border-[#E5E0D8] p-5 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E0D8]">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-[#57534E]">
                Day Details
              </div>
              <h3 className="font-display text-base font-semibold text-[#18181B]">
                {selectedDate ? formatUpcomingRowDate(selectedDate) : 'Select a day'}
              </h3>
            </div>
            {selectedDate && (
              <span className="text-xs font-mono text-[#57534E]">{selectedDate}</span>
            )}
          </div>

          {!selectedDate ? (
            <p className="text-xs text-[#57534E] py-4">
              Click any date on the calendar to inspect scheduled subscriptions and quick actions.
            </p>
          ) : selectedDayOccurrences.length === 0 ? (
            <div className="py-6 text-center space-y-3">
              <p className="text-xs text-[#57534E]">No bills scheduled for this day.</p>
              <button
                type="button"
                onClick={() => onAddSubscription(selectedDate)}
                className="px-3 py-1.5 text-xs font-medium bg-[#FAF8F5] hover:bg-[#F3F0EA] border border-[#E5E0D8] text-[#18181B] cursor-pointer"
              >
                + Schedule a payment
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {selectedDayOccurrences.map((occ) => {
                const sub = occ.subscription;
                const isForeign = occ.currencyCode.toUpperCase() !== primaryCurrencyCode;
                const isBusy = busyKey !== null && busyKey.endsWith(occ.key);

                return (
                  <div
                    key={occ.key}
                    className={`border p-3.5 space-y-2.5 ${
                      occ.isSkipped
                        ? 'border-dashed border-[#E5E0D8] bg-[#FAF8F5]/70 opacity-75'
                        : 'border-[#E5E0D8] bg-[#FAF8F5]/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <BrandFaviconBadge
                          name={sub.name}
                          domain={sub.websiteDomain}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div
                            className={`text-sm font-semibold text-[#18181B] truncate ${
                              occ.isSkipped ? 'line-through text-[#57534E]' : ''
                            }`}
                          >
                            {sub.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span className="px-1.5 py-0.5 text-[10px] font-medium bg-white border border-[#E5E0D8] text-[#57534E]">
                              {formatFrequencyBadge(sub)}
                            </span>
                            {sub.scope === 'family' && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#E6F4EC] text-[#0F5338]">
                                Family
                              </span>
                            )}
                            {occ.isSkipped && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#FEF3C7] text-[#92400E]">
                                Skipped
                              </span>
                            )}
                            {occ.isMoved && !occ.isSkipped && (
                              <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#E0F2FE] text-[#075985]">
                                Moved from {occ.originalDate}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-mono text-sm font-semibold tabular-nums text-[#18181B]">
                          {formatOriginalAmount(occ.amount, occ.currencyCode)}
                        </div>
                        {isForeign && (
                          <div className="font-mono text-[11px] tabular-nums text-[#57534E]">
                            ≈ {formatCurrency(occ.normalizedAmount, currencySymbol)}
                          </div>
                        )}
                      </div>
                    </div>

                    {occ.note && (
                      <p className="text-xs text-[#57534E] leading-relaxed">{occ.note}</p>
                    )}

                    {/* Quick Actions */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#E5E0D8]/70">
                      <button
                        type="button"
                        onClick={() => onEditSubscription(sub, occ)}
                        className="px-2 py-1 text-[11px] font-medium text-[#18181B] bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        Edit
                      </button>

                      {!occ.isSkipped && (
                        <button
                          type="button"
                          onClick={() => onSnoozeOccurrence(occ)}
                          className="px-2 py-1 text-[11px] font-medium text-[#18181B] bg-white hover:bg-[#FAF8F5] border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CalendarClock className="w-3 h-3" />
                          Snooze
                        </button>
                      )}

                      {occ.isOverridden ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runAction(`restore:${occ.key}`, () =>
                              onRestoreOverride(sub.id, occ.originalDate)
                            )
                          }
                          className="px-2 py-1 text-[11px] font-medium text-[#0F5338] bg-white hover:bg-[#E6F4EC] border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Restore
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runAction(`skip:${occ.key}`, () => onSkipOccurrence(occ))
                          }
                          className="px-2 py-1 text-[11px] font-medium text-[#57534E] hover:text-[#18181B] bg-white border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <SkipForward className="w-3 h-3" />
                          Skip
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(`status:${occ.key}`, () =>
                            onStatusChange(sub, sub.status === 'active' ? 'paused' : 'active')
                          )
                        }
                        className="px-2 py-1 text-[11px] font-medium text-[#57534E] hover:text-[#18181B] bg-white border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {sub.status === 'active' ? (
                          <>
                            <Pause className="w-3 h-3" />
                            Pause
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3" />
                            Resume
                          </>
                        )}
                      </button>

                      {sub.status !== 'cancelled' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runAction(`cancel:${occ.key}`, () =>
                              onStatusChange(sub, 'cancelled')
                            )
                          }
                          className="px-2 py-1 text-[11px] font-medium text-[#B91C1C] bg-white hover:bg-[#FEE2E2] border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3 h-3" />
                          Cancel
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onDeleteSubscription(sub)}
                        className="px-2 py-1 text-[11px] font-medium text-[#B91C1C] bg-white hover:bg-[#FEE2E2] border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      </section>

      {/* 4. CHRONOLOGICAL UPCOMING LIST */}
      <section className="bg-white border border-[#E5E0D8] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#E5E0D8]">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#18181B]">Upcoming</h2>
            <p className="text-xs text-[#57534E] mt-0.5">
              Chronological outgoing schedule across the next 90 days
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="sub-sort-select" className="text-xs text-[#57534E]">
              Sort:
            </label>
            <select
              id="sub-sort-select"
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as SortMode)}
              className="px-3 py-1.5 border border-[#E5E0D8] bg-[#FAF8F5] text-xs font-medium text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            >
              <option value="date">By date</option>
              <option value="amount_desc">Amount (High–Low)</option>
              <option value="amount_asc">Amount (Low–High)</option>
              <option value="name">Name</option>
            </select>
          </div>
        </div>

        {/* Compact Filter Chips */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {/* Kind filter */}
          <div className="inline-flex items-center gap-1 p-0.5 bg-[#FAF8F5] border border-[#E5E0D8]">
            {(
              [
                { id: 'all', label: 'All Types' },
                { id: 'recurring', label: 'Recurring' },
                { id: 'one_off', label: 'One-off' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKindFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                  kindFilter === opt.id
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Status filter */}
          <div className="inline-flex items-center gap-1 p-0.5 bg-[#FAF8F5] border border-[#E5E0D8]">
            {(
              [
                { id: 'active', label: 'Active' },
                { id: 'paused', label: 'Paused' },
                { id: 'cancelled', label: 'Cancelled' },
                { id: 'all', label: 'All Status' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setStatusFilter(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                  statusFilter === opt.id
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Currency filter */}
          {availableCurrencies.length > 1 && (
            <div className="inline-flex items-center gap-1 p-0.5 bg-[#FAF8F5] border border-[#E5E0D8]">
              <button
                type="button"
                onClick={() => setCurrencyFilter('ALL')}
                className={`px-2.5 py-1 text-xs font-mono font-medium cursor-pointer ${
                  currencyFilter === 'ALL'
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                All Currencies
              </button>
              {availableCurrencies.map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setCurrencyFilter(code)}
                  className={`px-2.5 py-1 text-xs font-mono font-medium cursor-pointer ${
                    currencyFilter === code
                      ? 'bg-[#18181B] text-white'
                      : 'text-[#57534E] hover:text-[#18181B]'
                  }`}
                >
                  {code}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Upcoming Rows */}
        {upcomingOccurrences.length === 0 ? (
          <div className="py-10 text-center bg-[#FAF8F5] border border-[#E5E0D8] space-y-3">
            <p className="text-sm text-[#57534E]">
              {subscriptions.length === 0
                ? 'No subscriptions added yet. Add your first recurring bill or planned payment.'
                : 'No upcoming occurrences match the selected filters.'}
            </p>
            {subscriptions.length === 0 && (
              <button
                type="button"
                onClick={() => onAddSubscription(selectedDate ?? undefined)}
                className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium cursor-pointer"
              >
                + Add Subscription
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#E5E0D8] border border-[#E5E0D8]">
            {upcomingOccurrences.map((occ) => {
              const sub = occ.subscription;
              const isForeign = occ.currencyCode.toUpperCase() !== primaryCurrencyCode;
              const isBusy = busyKey !== null && busyKey.endsWith(occ.key);

              return (
                <div
                  key={occ.key}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#FAF8F5]/70 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <BrandFaviconBadge
                      name={sub.name}
                      domain={sub.websiteDomain}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-[#18181B] truncate">
                          {sub.name}
                        </span>
                        <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#FAF8F5] border border-[#E5E0D8] text-[#57534E]">
                          {formatFrequencyBadge(sub)}
                        </span>
                        {sub.scope === 'family' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#E6F4EC] text-[#0F5338]">
                            Family
                          </span>
                        )}
                        {occ.isMoved && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium bg-[#E0F2FE] text-[#075985]">
                            Snoozed
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#57534E] mt-0.5">
                        {formatUpcomingRowDate(occ.effectiveDate)}
                        {occ.note ? ` · ${occ.note}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                    {/* Quick Action Buttons */}
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title={sub.status === 'active' ? 'Pause series' : 'Resume series'}
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(`status:${occ.key}`, () =>
                            onStatusChange(sub, sub.status === 'active' ? 'paused' : 'active')
                          )
                        }
                        className="p-1.5 text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer disabled:opacity-50"
                      >
                        {sub.status === 'active' ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Skip this occurrence"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(`skip:${occ.key}`, () => onSkipOccurrence(occ))
                        }
                        className="p-1.5 text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer disabled:opacity-50"
                      >
                        <SkipForward className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Snooze / move date"
                        onClick={() => onSnoozeOccurrence(occ)}
                        className="p-1.5 text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer"
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Edit subscription"
                        onClick={() => onEditSubscription(sub, occ)}
                        className="p-1.5 text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        title="Delete subscription"
                        onClick={() => onDeleteSubscription(sub)}
                        className="p-1.5 text-[#B91C1C] hover:bg-[#FEE2E2] border border-[#E5E0D8] bg-white cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Right-Aligned Amount */}
                    <div className="text-right min-w-[92px]">
                      <div className="font-mono text-sm font-semibold tabular-nums text-[#18181B]">
                        {formatOriginalAmount(occ.amount, occ.currencyCode)}
                      </div>
                      {isForeign && (
                        <div className="font-mono text-[11px] tabular-nums text-[#57534E]">
                          ≈ {formatCurrency(occ.normalizedAmount, currencySymbol)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Paused / Cancelled Subscriptions Management Section */}
        {inactiveSubscriptions.length > 0 && (
          <div className="pt-4 border-t border-[#E5E0D8] space-y-3">
            <h3 className="font-display text-base font-semibold text-[#18181B]">
              Paused &amp; Cancelled Subscriptions ({inactiveSubscriptions.length})
            </h3>
            <div className="divide-y divide-[#E5E0D8] border border-[#E5E0D8]">
              {inactiveSubscriptions.map((sub) => {
                const isBusy = busyKey === `inactive:${sub.id}`;
                return (
                  <div
                    key={sub.id}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#FAF8F5]/50"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <BrandFaviconBadge
                        name={sub.name}
                        domain={sub.websiteDomain}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-[#18181B] truncate">
                            {sub.name}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 text-[10px] font-medium capitalize ${
                              sub.status === 'paused'
                                ? 'bg-[#FEF3C7] text-[#92400E]'
                                : 'bg-[#FEE2E2] text-[#B91C1C]'
                            }`}
                          >
                            {sub.status}
                          </span>
                        </div>
                        <div className="text-xs text-[#57534E] font-mono">
                          {formatOriginalAmount(sub.amount, sub.currencyCode)} ·{' '}
                          {formatFrequencyBadge(sub)}
                          {sub.statusChangedAt ? ` · Since ${sub.statusChangedAt}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runAction(`inactive:${sub.id}`, () =>
                            onStatusChange(sub, 'active')
                          )
                        }
                        className="px-2.5 py-1 text-xs font-medium text-[#0F5338] bg-white hover:bg-[#E6F4EC] border border-[#E5E0D8] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" />
                        Resume
                      </button>
                      <button
                        type="button"
                        onClick={() => onEditSubscription(sub)}
                        className="px-2.5 py-1 text-xs font-medium text-[#57534E] hover:text-[#18181B] bg-white border border-[#E5E0D8] cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSubscription(sub)}
                        className="px-2.5 py-1 text-xs font-medium text-[#B91C1C] hover:bg-[#FEE2E2] bg-white border border-[#E5E0D8] cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
