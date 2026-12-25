import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  Check,
  Clock,
  Globe,
  X,
} from 'lucide-react';
import type {
  CreateSubscriptionInput,
  UpdateSubscriptionInput,
} from '../repositories/financeRepository';
import {
  CURRENCY_PRESETS,
  type CustomRecurrenceUnit,
  type RecurrenceFrequency,
  type SubscriptionEditScope,
  type SubscriptionItem,
  type SubscriptionKind,
  type SubscriptionOccurrence,
  VALIDATION_LIMITS,
  type WorkspaceScope,
} from '../types/finance';
import { getTodayDateString } from '../utils/formatters';
import {
  addDaysIso,
  addMonthsClamped,
  getBrandMonogram,
  getFaviconUrl,
  inferDomainFromName,
  isValidCalendarDate,
  sanitizeDomain,
} from '../utils/subscriptions';

export const BrandFaviconBadge: React.FC<{
  name: string;
  domain: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ name, domain, size = 'md', className = '' }) => {
  const faviconUrl = getFaviconUrl(domain);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [faviconUrl]);

  const sizeClass =
    size === 'xs'
      ? 'w-5 h-5 text-[9px] rounded-[5px]'
      : size === 'sm'
      ? 'w-7 h-7 text-[10px] rounded-md'
      : size === 'lg'
      ? 'w-11 h-11 text-sm rounded-xl'
      : 'w-9 h-9 text-xs rounded-lg';

  const monogram = getBrandMonogram(name || 'S');

  if (faviconUrl && !imgFailed) {
    return (
      <span
        className={`inline-flex items-center justify-center shrink-0 overflow-hidden bg-[#FAF8F5] border border-[#E5E0D8] ${sizeClass} ${className}`}
      >
        <img
          src={faviconUrl}
          alt={name || domain}
          className="w-full h-full object-contain p-0.5"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center shrink-0 font-semibold tracking-tight border border-black/5 select-none ${sizeClass} ${className}`}
      style={{ backgroundColor: monogram.bgHex, color: monogram.textHex }}
      aria-hidden="true"
    >
      {monogram.initials}
    </span>
  );
};

// =========================================================================
// 1. SUBSCRIPTION CREATE / EDIT MODAL
// =========================================================================

interface SubscriptionFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingSubscription: SubscriptionItem | null;
  editingOccurrence?: SubscriptionOccurrence | null;
  defaultStartDate?: string;
  defaultScope: WorkspaceScope;
  hasFamily: boolean;
  isGuestMode: boolean;
  primaryCurrencyCode: string;
  defaultReminderDays: number;
  onCreate: (input: CreateSubscriptionInput) => Promise<void>;
  onUpdateDirect: (subscriptionId: string, input: UpdateSubscriptionInput) => Promise<void>;
  onRequestEditScope: (
    subscription: SubscriptionItem,
    occurrenceDate: string,
    occurrenceEffectiveDate: string,
    draft: UpdateSubscriptionInput
  ) => void;
}

export const SubscriptionFormModal: React.FC<SubscriptionFormModalProps> = ({
  isOpen,
  onClose,
  editingSubscription,
  editingOccurrence,
  defaultStartDate,
  defaultScope,
  hasFamily,
  isGuestMode,
  primaryCurrencyCode,
  defaultReminderDays,
  onCreate,
  onUpdateDirect,
  onRequestEditScope,
}) => {
  const [name, setName] = useState('');
  const [websiteDomain, setWebsiteDomain] = useState('');
  const [domainManuallyEdited, setDomainManuallyEdited] = useState(false);
  const [kind, setKind] = useState<SubscriptionKind>('recurring');
  const [amount, setAmount] = useState('');
  const [currencyCode, setCurrencyCode] = useState(primaryCurrencyCode || 'EUR');
  const [customFxRate, setCustomFxRate] = useState('');
  const [frequency, setFrequency] = useState<RecurrenceFrequency>('monthly');
  const [customInterval, setCustomInterval] = useState('1');
  const [customUnit, setCustomUnit] = useState<CustomRecurrenceUnit>('months');
  const [startDate, setStartDate] = useState(getTodayDateString());
  const [endDate, setEndDate] = useState(addMonthsClamped(getTodayDateString(), 12));
  const [scope, setScope] = useState<WorkspaceScope>('personal');
  const [useDefaultReminder, setUseDefaultReminder] = useState(true);
  const [reminderDaysBefore, setReminderDaysBefore] = useState(String(defaultReminderDays));
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const prevInitKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      prevInitKeyRef.current = null;
      return;
    }

    const initKey = `${editingSubscription?.id ?? 'new'}:${editingOccurrence?.key ?? 'series'}`;
    if (prevInitKeyRef.current === initKey) {
      return;
    }
    prevInitKeyRef.current = initKey;

    setError(null);
    setSubmitting(false);

    if (editingSubscription) {
      setName(editingSubscription.name);
      setWebsiteDomain(editingSubscription.websiteDomain || '');
      setDomainManuallyEdited(Boolean(editingSubscription.websiteDomain));
      setKind(editingSubscription.kind);
      setAmount(
        String(editingOccurrence ? editingOccurrence.amount : editingSubscription.amount)
      );
      setCurrencyCode(editingSubscription.currencyCode || primaryCurrencyCode || 'EUR');
      setCustomFxRate(
        editingSubscription.customFxRate !== undefined
          ? String(editingSubscription.customFxRate)
          : ''
      );
      setFrequency(editingSubscription.frequency ?? 'monthly');
      setCustomInterval(String(editingSubscription.customInterval ?? 1));
      setCustomUnit(editingSubscription.customUnit ?? 'months');
      setStartDate(
        editingOccurrence ? editingOccurrence.effectiveDate : editingSubscription.startDate
      );
      setEndDate(editingSubscription.endDate);
      setScope(editingSubscription.scope);
      const hasCustomReminder = editingSubscription.reminderDaysBefore !== undefined;
      setUseDefaultReminder(!hasCustomReminder);
      setReminderDaysBefore(
        String(
          hasCustomReminder
            ? editingSubscription.reminderDaysBefore
            : defaultReminderDays
        )
      );
      setNote(editingOccurrence ? editingOccurrence.note : editingSubscription.note || '');
    } else {
      const initialStartDate =
        defaultStartDate && isValidCalendarDate(defaultStartDate)
          ? defaultStartDate
          : getTodayDateString();
      setName('');
      setWebsiteDomain('');
      setDomainManuallyEdited(false);
      setKind('recurring');
      setAmount('');
      setCurrencyCode(primaryCurrencyCode || 'EUR');
      setCustomFxRate('');
      setFrequency('monthly');
      setCustomInterval('1');
      setCustomUnit('months');
      setStartDate(initialStartDate);
      setEndDate(addMonthsClamped(initialStartDate, 12));
      setScope(!isGuestMode && hasFamily ? defaultScope : 'personal');
      setUseDefaultReminder(true);
      setReminderDaysBefore(String(defaultReminderDays));
      setNote('');
    }
  }, [
    isOpen,
    editingSubscription,
    editingOccurrence,
    defaultStartDate,
    defaultScope,
    hasFamily,
    isGuestMode,
    primaryCurrencyCode,
    defaultReminderDays,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const handleNameChange = (nextName: string) => {
    setName(nextName);
    if (!domainManuallyEdited) {
      const inferred = inferDomainFromName(nextName);
      setWebsiteDomain(inferred);
    }
  };

  const applyQuickEndDate = (monthsToAdd: number) => {
    if (!isValidCalendarDate(startDate)) return;
    setEndDate(addMonthsClamped(startDate, monthsToAdd));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > VALIDATION_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH) {
      setError(
        `Please enter a subscription name (max ${VALIDATION_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH} characters).`
      );
      return;
    }

    const parsedAmount = Number(amount);
    if (
      !Number.isFinite(parsedAmount) ||
      parsedAmount <= 0 ||
      parsedAmount > VALIDATION_LIMITS.MAX_AMOUNT
    ) {
      setError('Please enter a positive amount.');
      return;
    }

    if (!isValidCalendarDate(startDate)) {
      setError('Please enter a valid start date (YYYY-MM-DD).');
      return;
    }

    const resolvedEndDate = kind === 'one_off' ? startDate : endDate;
    if (!isValidCalendarDate(resolvedEndDate)) {
      setError('Please enter a valid end date (YYYY-MM-DD).');
      return;
    }
    if (resolvedEndDate < startDate) {
      setError('End date must be on or after the start date.');
      return;
    }
    const maxEndDate = addMonthsClamped(
      startDate,
      VALIDATION_LIMITS.SUBSCRIPTION_MAX_SPAN_YEARS * 12
    );
    if (resolvedEndDate > maxEndDate) {
      setError(
        `End date cannot be more than ${VALIDATION_LIMITS.SUBSCRIPTION_MAX_SPAN_YEARS} years after start date.`
      );
      return;
    }

    let parsedCustomFx: number | undefined;
    if (currencyCode !== primaryCurrencyCode && customFxRate.trim() !== '') {
      const fx = Number(customFxRate);
      if (
        !Number.isFinite(fx) ||
        fx <= 0 ||
        fx > VALIDATION_LIMITS.SUBSCRIPTION_MAX_CUSTOM_FX_RATE
      ) {
        setError('Custom FX rate must be a positive number.');
        return;
      }
      parsedCustomFx = fx;
    }

    let parsedInterval: number | undefined;
    let parsedUnit: CustomRecurrenceUnit | undefined;
    if (kind === 'recurring' && frequency === 'custom') {
      const n = Number(customInterval);
      if (
        !Number.isInteger(n) ||
        n < VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MIN ||
        n > VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MAX
      ) {
        setError(
          `Custom interval must be a whole number between ${VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MIN} and ${VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MAX}.`
        );
        return;
      }
      parsedInterval = n;
      parsedUnit = customUnit;
    }

    const trimmedDomain = websiteDomain.trim();
    const cleanedDomain = trimmedDomain ? sanitizeDomain(trimmedDomain) : '';
    if (trimmedDomain && !cleanedDomain) {
      setError('Please enter a valid domain name (e.g. spotify.com) or leave it blank.');
      return;
    }

    let parsedReminderDays: number | undefined;
    if (!useDefaultReminder) {
      const d = Number(reminderDaysBefore);
      if (
        !Number.isInteger(d) ||
        d < 0 ||
        d > VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX
      ) {
        setError(
          `Reminder lead time must be between 0 and ${VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX} days.`
        );
        return;
      }
      parsedReminderDays = d;
    }

    const trimmedNote = note.trim();
    if (trimmedNote.length > VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH) {
      setError(`Note cannot exceed ${VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH} characters.`);
      return;
    }

    // If editing an existing recurring subscription from a specific occurrence -> ask Edit Scope
    if (editingSubscription && editingSubscription.kind === 'recurring' && editingOccurrence) {
      const draft: UpdateSubscriptionInput = {
        name: trimmedName,
        scope: !isGuestMode && hasFamily ? scope : editingSubscription.scope,
        kind,
        amount: parsedAmount,
        currencyCode,
        customFxRate: parsedCustomFx ?? null,
        frequency: kind === 'recurring' ? frequency : undefined,
        customInterval: parsedInterval,
        customUnit: parsedUnit,
        startDate,
        endDate: resolvedEndDate,
        websiteDomain: cleanedDomain,
        reminderDaysBefore: parsedReminderDays ?? null,
        note: trimmedNote,
      };
      onRequestEditScope(
        editingSubscription,
        editingOccurrence.originalDate,
        editingOccurrence.effectiveDate,
        draft
      );
      return;
    }

    setSubmitting(true);
    try {
      if (editingSubscription) {
        await onUpdateDirect(editingSubscription.id, {
          name: trimmedName,
          scope: !isGuestMode && hasFamily ? scope : editingSubscription.scope,
          kind,
          amount: parsedAmount,
          currencyCode,
          customFxRate: parsedCustomFx ?? null,
          frequency: kind === 'recurring' ? frequency : undefined,
          customInterval: parsedInterval,
          customUnit: parsedUnit,
          startDate,
          endDate: resolvedEndDate,
          websiteDomain: cleanedDomain,
          reminderDaysBefore: parsedReminderDays ?? null,
          note: trimmedNote,
          editScope: 'all',
        });
      } else {
        await onCreate({
          name: trimmedName,
          scope: !isGuestMode && hasFamily ? scope : 'personal',
          kind,
          amount: parsedAmount,
          currencyCode,
          customFxRate: parsedCustomFx,
          frequency: kind === 'recurring' ? frequency : undefined,
          customInterval: parsedInterval,
          customUnit: parsedUnit,
          startDate,
          endDate: resolvedEndDate,
          websiteDomain: cleanedDomain,
          reminderDaysBefore: parsedReminderDays,
          note: trimmedNote,
        });
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save subscription.');
    } finally {
      setSubmitting(false);
    }
  };

  const isForeignCurrency = currencyCode !== primaryCurrencyCode;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sub-form-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="bg-white border border-[#E5E0D8] w-full max-w-lg my-auto shadow-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E0D8]">
          <div>
            <h2
              id="sub-form-modal-title"
              className="font-display text-lg font-semibold text-[#18181B]"
            >
              {editingSubscription ? 'Edit Subscription' : 'Add Subscription'}
            </h2>
            {editingOccurrence && (
              <p className="text-xs text-[#57534E] mt-0.5">
                Editing occurrence scheduled for{' '}
                <span className="font-mono text-[#18181B]">{editingOccurrence.originalDate}</span>
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] px-3.5 py-2.5 text-xs"
            >
              {error}
            </div>
          )}

          {/* Name + Live Brand Icon Preview */}
          <div className="flex items-end gap-3">
            <div className="flex-1">
              <label className="block text-xs font-medium text-[#18181B] mb-1">
                Name <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={VALIDATION_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH}
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. Spotify, Figma, Gym"
                className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
            <div className="pb-0.5" title="Brand icon preview">
              <BrandFaviconBadge name={name || 'S'} domain={websiteDomain} size="md" />
            </div>
          </div>

          {/* Website Domain */}
          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1">
              Website Domain <span className="text-[#57534E] font-normal">(optional, for icon)</span>
            </label>
            <div className="relative">
              <Globe className="w-3.5 h-3.5 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                maxLength={VALIDATION_LIMITS.SUBSCRIPTION_DOMAIN_MAX_LENGTH}
                value={websiteDomain}
                onChange={(e) => {
                  setWebsiteDomain(e.target.value);
                  setDomainManuallyEdited(true);
                }}
                placeholder="spotify.com"
                className="w-full pl-8 pr-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm text-[#18181B] font-mono focus:outline-none focus:border-[#0F5338]"
              />
            </div>
          </div>

          {/* Kind Switcher */}
          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1">Payment Type</label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'recurring', label: 'Recurring Subscription' },
                  { id: 'one_off', label: 'One-off Payment' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setKind(opt.id);
                    if (opt.id === 'one_off') {
                      setEndDate(startDate);
                    } else if (endDate <= startDate && isValidCalendarDate(startDate)) {
                      setEndDate(addMonthsClamped(startDate, 12));
                    }
                  }}
                  className={`px-3 py-2 text-xs font-medium border transition-colors cursor-pointer ${
                    kind === opt.id
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : 'bg-[#FAF8F5] text-[#57534E] border-[#E5E0D8] hover:text-[#18181B]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Amount + Currency */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1">
                Amount <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={VALIDATION_LIMITS.MAX_AMOUNT}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="14.99"
                className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm font-mono tabular-nums text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1">Currency</label>
              <select
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              >
                {CURRENCY_PRESETS.map((preset) => (
                  <option key={preset.code} value={preset.code}>
                    {preset.code} ({preset.symbol}) — {preset.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Optional Custom FX Rate when non-primary currency */}
          {isForeignCurrency && (
            <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3">
              <label className="block text-xs font-medium text-[#18181B] mb-1">
                Custom FX Rate{' '}
                <span className="text-[#57534E] font-normal">
                  (optional — overrides ECB rate)
                </span>
              </label>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-[#57534E] whitespace-nowrap">
                  1 {currencyCode} =
                </span>
                <input
                  type="number"
                  step="any"
                  min="0.000001"
                  max={VALIDATION_LIMITS.SUBSCRIPTION_MAX_CUSTOM_FX_RATE}
                  value={customFxRate}
                  onChange={(e) => setCustomFxRate(e.target.value)}
                  placeholder="Auto ECB"
                  className="flex-1 px-2.5 py-1.5 border border-[#E5E0D8] bg-white text-xs font-mono tabular-nums text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
                <span className="text-xs font-mono text-[#57534E] whitespace-nowrap">
                  {primaryCurrencyCode}
                </span>
              </div>
            </div>
          )}

          {/* Recurrence Frequency */}
          {kind === 'recurring' && (
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#18181B] mb-1">
                  Billing Frequency
                </label>
                <select
                  value={frequency}
                  onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}
                  className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                >
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Every 2 Weeks (Biweekly)</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly (Every 3 Months)</option>
                  <option value="yearly">Yearly</option>
                  <option value="custom">Custom Interval...</option>
                </select>
              </div>

              {frequency === 'custom' && (
                <div className="grid grid-cols-2 gap-3 bg-[#FAF8F5] border border-[#E5E0D8] p-3">
                  <div>
                    <label className="block text-xs font-medium text-[#18181B] mb-1">
                      Every N
                    </label>
                    <input
                      type="number"
                      min={VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MIN}
                      max={VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MAX}
                      step="1"
                      value={customInterval}
                      onChange={(e) => setCustomInterval(e.target.value)}
                      className="w-full px-3 py-1.5 border border-[#E5E0D8] bg-white text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#18181B] mb-1">Unit</label>
                    <select
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as CustomRecurrenceUnit)}
                      className="w-full px-3 py-1.5 border border-[#E5E0D8] bg-white text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                    >
                      <option value="days">Days</option>
                      <option value="weeks">Weeks</option>
                      <option value="months">Months</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Start Date & Explicit End Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1">
                {kind === 'one_off' ? 'Due Date' : 'Start Date'}{' '}
                <span className="text-[#B91C1C]">*</span>
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  if (kind === 'one_off') {
                    setEndDate(e.target.value);
                  }
                }}
                className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>

            {kind === 'recurring' && (
              <div>
                <label className="block text-xs font-medium text-[#18181B] mb-1">
                  End Date <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  type="date"
                  required
                  value={endDate}
                  min={startDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
                <div className="flex items-center gap-1.5 mt-1.5">
                  {[
                    { label: '+6m', months: 6 },
                    { label: '+1y', months: 12 },
                    { label: '+2y', months: 24 },
                    { label: '+5y', months: 60 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => applyQuickEndDate(preset.months)}
                      className="px-2 py-0.5 text-[11px] font-mono bg-[#FAF8F5] hover:bg-[#F3F0EA] border border-[#E5E0D8] text-[#57534E] hover:text-[#18181B] cursor-pointer"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Workspace Scope (shown whenever authenticated with a Family workspace) */}
          {!isGuestMode && hasFamily && (
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1">
                Workspace Scope
              </label>
              <div className="grid grid-cols-2 gap-2">
                {(['personal', 'family'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScope(s)}
                    className={`px-3 py-2 text-xs font-medium border capitalize cursor-pointer ${
                      scope === s
                        ? 'bg-[#0F5338] text-white border-[#0F5338]'
                        : 'bg-[#FAF8F5] text-[#57534E] border-[#E5E0D8] hover:text-[#18181B]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Advance Reminder */}
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3 space-y-2">
            <label className="flex items-center gap-2 text-xs text-[#18181B] cursor-pointer">
              <input
                type="checkbox"
                checked={useDefaultReminder}
                onChange={(e) => setUseDefaultReminder(e.target.checked)}
                className="accent-[#0F5338]"
              />
              <span>
                Use default advance reminder (
                <span className="font-mono font-medium">
                  {defaultReminderDays} day{defaultReminderDays === 1 ? '' : 's'}
                </span>{' '}
                before)
              </span>
            </label>
            {!useDefaultReminder && (
              <div className="flex items-center gap-2 pl-5">
                <span className="text-xs text-[#57534E]">Remind me</span>
                <input
                  type="number"
                  min={0}
                  max={VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX}
                  step={1}
                  value={reminderDaysBefore}
                  onChange={(e) => setReminderDaysBefore(e.target.value)}
                  className="w-20 px-2 py-1 border border-[#E5E0D8] bg-white text-xs font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
                <span className="text-xs text-[#57534E]">days before due date (0–60)</span>
              </div>
            )}
          </div>

          {/* Note */}
          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1">
              Note <span className="text-[#57534E] font-normal">(optional)</span>
            </label>
            <textarea
              rows={2}
              maxLength={VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Plan details, billing card, or cancellation reminder..."
              className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0F5338] hover:bg-[#0A3D28] cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
                : editingSubscription
                ? editingSubscription.kind === 'recurring' && editingOccurrence
                  ? 'Continue...'
                  : 'Save Changes'
                : 'Add Subscription'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================================
// 2. EDIT SCOPE MODAL (THIS | THIS_AND_FUTURE | ALL)
// =========================================================================

interface EditScopeModalProps {
  isOpen: boolean;
  subscription: SubscriptionItem | null;
  occurrenceDate: string;
  workspaceScopeChanged?: boolean;
  onClose: () => void;
  onConfirm: (scope: SubscriptionEditScope, clearOverrides: boolean) => Promise<void>;
}

export const EditScopeModal: React.FC<EditScopeModalProps> = ({
  isOpen,
  subscription,
  occurrenceDate,
  workspaceScopeChanged = false,
  onClose,
  onConfirm,
}) => {
  const [selectedScope, setSelectedScope] = useState<SubscriptionEditScope>('this');
  const [clearOverrides, setClearOverrides] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const prevKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      prevKeyRef.current = null;
      return;
    }
    const key = `${subscription?.id ?? ''}:${occurrenceDate}:${workspaceScopeChanged ? 'scope' : 'same'}`;
    if (prevKeyRef.current === key) return;
    prevKeyRef.current = key;
    setSelectedScope(workspaceScopeChanged ? 'all' : 'this');
    setClearOverrides(false);
    setError(null);
    setSubmitting(false);
  }, [isOpen, subscription?.id, occurrenceDate, workspaceScopeChanged]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen || !subscription) return null;

  const existingOverridesCount = subscription.overrides.length;

  const handleConfirm = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm(selectedScope, selectedScope === 'all' ? clearOverrides : false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply scoped edit.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-scope-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="bg-white border border-[#E5E0D8] w-full max-w-md shadow-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E0D8]">
          <div>
            <h2
              id="edit-scope-modal-title"
              className="font-display text-lg font-semibold text-[#18181B]"
            >
              Apply Changes To
            </h2>
            <p className="text-xs text-[#57534E] mt-0.5">
              {subscription.name} · <span className="font-mono">{occurrenceDate}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] px-3.5 py-2.5 text-xs"
            >
              {error}
            </div>
          )}

          <div className="space-y-2.5">
            {(
              [
                {
                  id: 'this',
                  title: 'This occurrence only',
                  desc: workspaceScopeChanged
                    ? 'Overrides date, amount, or note for this single billing date. Workspace scope changes only apply to This and future or All occurrences.'
                    : 'Overrides date, amount, or note for this single billing date without altering the rest of the series.',
                },
                {
                  id: 'this_and_future',
                  title: 'This and future occurrences',
                  desc: 'Splits the series here: past occurrences stay unchanged, and a new series starts from this date.',
                },
                {
                  id: 'all',
                  title: 'All occurrences in series',
                  desc: 'Updates the entire recurring subscription from start date to end date.',
                },
              ] as const
            ).map((option) => (
              <label
                key={option.id}
                className={`block p-3.5 border cursor-pointer transition-colors ${
                  selectedScope === option.id
                    ? 'border-[#0F5338] bg-[#FAF8F5]'
                    : 'border-[#E5E0D8] bg-white hover:bg-[#FAF8F5]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="editScope"
                    value={option.id}
                    checked={selectedScope === option.id}
                    onChange={() => setSelectedScope(option.id)}
                    className="mt-0.5 accent-[#0F5338]"
                  />
                  <div>
                    <div className="text-sm font-medium text-[#18181B]">{option.title}</div>
                    <div className="text-xs text-[#57534E] mt-0.5">{option.desc}</div>
                  </div>
                </div>
              </label>
            ))}
          </div>

          {selectedScope === 'all' && existingOverridesCount > 0 && (
            <div className="bg-[#FEF3C7] border border-[#D97706]/40 p-3.5 space-y-2">
              <div className="flex items-start gap-2 text-xs text-[#92400E]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  This series has{' '}
                  <strong className="font-semibold">
                    {existingOverridesCount} existing override
                    {existingOverridesCount === 1 ? '' : 's'}
                  </strong>{' '}
                  (skipped or modified dates). They will remain intact unless you choose to reset
                  them.
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs text-[#92400E] pl-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clearOverrides}
                  onChange={(e) => setClearOverrides(e.target.checked)}
                  className="accent-[#92400E]"
                />
                <span>Reset existing overrides</span>
              </label>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirm()}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0F5338] hover:bg-[#0A3D28] cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Applying...' : 'Confirm & Save'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// 3. SNOOZE / MOVE OCCURRENCE MODAL
// =========================================================================

interface SnoozeOccurrenceModalProps {
  isOpen: boolean;
  occurrence: SubscriptionOccurrence | null;
  onClose: () => void;
  onConfirm: (
    subscriptionId: string,
    originalDate: string,
    overrideDate: string,
    overrideNote?: string
  ) => Promise<void>;
}

export const SnoozeOccurrenceModal: React.FC<SnoozeOccurrenceModalProps> = ({
  isOpen,
  occurrence,
  onClose,
  onConfirm,
}) => {
  const [targetDate, setTargetDate] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const prevKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      prevKeyRef.current = null;
      return;
    }
    const key = occurrence?.key ?? '';
    if (prevKeyRef.current === key) return;
    prevKeyRef.current = key;

    if (occurrence) {
      setTargetDate(addDaysIso(occurrence.effectiveDate, 3));
      setNote(occurrence.note || '');
    }
    setError(null);
    setSubmitting(false);
  }, [isOpen, occurrence]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen || !occurrence) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isValidCalendarDate(targetDate)) {
      setError('Please select a valid date (YYYY-MM-DD).');
      return;
    }
    const trimmedNote = note.trim();
    if (trimmedNote.length > VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH) {
      setError(`Note cannot exceed ${VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    try {
      await onConfirm(
        occurrence.subscriptionId,
        occurrence.originalDate,
        targetDate,
        trimmedNote !== occurrence.subscription.note ? trimmedNote : undefined
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to snooze occurrence.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="snooze-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="bg-white border border-[#E5E0D8] w-full max-w-md shadow-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E0D8]">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="w-4 h-4 text-[#0F5338]" />
            <div>
              <h2
                id="snooze-modal-title"
                className="font-display text-lg font-semibold text-[#18181B]"
              >
                Snooze Occurrence
              </h2>
              <p className="text-xs text-[#57534E]">
                {occurrence.subscription.name} · Current date{' '}
                <span className="font-mono">{occurrence.effectiveDate}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] px-3.5 py-2.5 text-xs"
            >
              {error}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              Quick Postpone
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: '+1 day', days: 1 },
                { label: '+3 days', days: 3 },
                { label: '+1 week', days: 7 },
              ].map((opt) => {
                const candidate = addDaysIso(occurrence.effectiveDate, opt.days);
                const active = targetDate === candidate;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setTargetDate(candidate)}
                    className={`px-3 py-2 text-xs font-medium border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0F5338] text-white border-[#0F5338]'
                        : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8] hover:bg-[#F3F0EA]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1">
              New Due Date <span className="text-[#B91C1C]">*</span>
            </label>
            <input
              type="date"
              required
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1">
              Note <span className="text-[#57534E] font-normal">(optional)</span>
            </label>
            <input
              type="text"
              maxLength={VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Reason for moving this due date..."
              className="w-full px-3 py-2 border border-[#E5E0D8] bg-[#FAF8F5] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0F5338] hover:bg-[#0A3D28] cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Move Due Date'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================================
// 4. REMINDER SETTINGS MODAL
// =========================================================================

interface ReminderSettingsModalProps {
  isOpen: boolean;
  defaultReminderDays: number;
  onClose: () => void;
  onSaveDefaultReminderDays: (days: number) => Promise<void>;
}

export const ReminderSettingsModal: React.FC<ReminderSettingsModalProps> = ({
  isOpen,
  defaultReminderDays,
  onClose,
  onSaveDefaultReminderDays,
}) => {
  const [days, setDays] = useState(String(defaultReminderDays));
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setDays(String(defaultReminderDays));
    setError(null);
    setSubmitting(false);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setNotifPermission(window.Notification.permission);
    } else {
      setNotifPermission('unsupported');
    }
  }, [isOpen, defaultReminderDays]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    try {
      const result = await window.Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      setNotifPermission('denied');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = Number(days);
    if (
      !Number.isInteger(parsed) ||
      parsed < 0 ||
      parsed > VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX
    ) {
      setError(
        `Please enter a whole number between 0 and ${VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX} days.`
      );
      return;
    }

    setSubmitting(true);
    try {
      await onSaveDefaultReminderDays(parsed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reminder settings.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reminder-settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="bg-white border border-[#E5E0D8] w-full max-w-md shadow-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E5E0D8]">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#0F5338]" />
            <h2
              id="reminder-settings-modal-title"
              className="font-display text-lg font-semibold text-[#18181B]"
            >
              Reminder Settings
            </h2>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close modal"
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {error && (
            <div
              role="alert"
              className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] px-3.5 py-2.5 text-xs"
            >
              {error}
            </div>
          )}

          <div className="space-y-2.5">
            <label className="block text-xs font-medium text-[#18181B]">
              Default Advance Reminder Lead Time
            </label>
            <p className="text-xs text-[#57534E]">
              Show in-app due-soon banners (and browser alerts if enabled) this many days before a
              bill is due. Individual subscriptions can override this value.
            </p>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#57534E]" />
              <input
                type="number"
                min={0}
                max={VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX}
                step={1}
                value={days}
                onChange={(e) => setDays(e.target.value)}
                className="w-24 px-3 py-1.5 border border-[#E5E0D8] bg-[#FAF8F5] text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
              <span className="text-xs text-[#57534E]">days before due date (0–60)</span>
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[0, 1, 3, 7, 14].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setDays(String(preset))}
                  className={`px-2.5 py-1 text-xs font-mono border cursor-pointer ${
                    Number(days) === preset
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : 'bg-[#FAF8F5] text-[#57534E] border-[#E5E0D8] hover:text-[#18181B]'
                  }`}
                >
                  {preset === 0 ? 'Same day' : `${preset}d`}
                </button>
              ))}
            </div>
          </div>

          {/* Browser Notification Opt-in */}
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[#18181B]">Browser Notifications</div>
                <div className="text-[11px] text-[#57534E] mt-0.5">
                  Optional desktop alerts when FinTrack is open and a subscription is due soon.
                </div>
              </div>
              {notifPermission === 'granted' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-[#E6F4EC] text-[#0F5338] whitespace-nowrap">
                  <Check className="w-3 h-3" />
                  Enabled
                </span>
              ) : notifPermission === 'unsupported' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#57534E] bg-white border border-[#E5E0D8] whitespace-nowrap">
                  <BellOff className="w-3 h-3" />
                  Unsupported
                </span>
              ) : notifPermission === 'denied' ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-[#B91C1C] bg-[#FEE2E2] whitespace-nowrap">
                  <BellOff className="w-3 h-3" />
                  Blocked
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleRequestNotifications()}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E5E0D8] hover:bg-[#F3F0EA] text-[#18181B] cursor-pointer whitespace-nowrap"
                >
                  Enable Alerts
                </button>
              )}
            </div>
            {notifPermission === 'denied' && (
              <p className="text-[11px] text-[#57534E]">
                Notifications are blocked in your browser site settings. In-app reminder banners
                will still appear automatically.
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] border border-[#E5E0D8] bg-white cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-[#0F5338] hover:bg-[#0A3D28] cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
