import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_REMINDER_DAYS,
  VALIDATION_LIMITS,
  type AccountCategory,
  type CustomRecurrenceUnit,
  type EntryType,
  type FinanceAccount,
  type GuestAccountSyncInput,
  type GuestDataSummary,
  type GuestEntrySyncInput,
  type GuestStorageEnvelope,
  type GuestSubscriptionSyncInput,
  type GuestSyncRequest,
  type LedgerEntry,
  type RecurrenceFrequency,
  type SubscriptionItem,
  type SubscriptionKind,
  type SubscriptionOverride,
  type SubscriptionStatus,
} from '../types/finance.ts';
import {
  getTodayDateString,
  isValidCurrencySymbol,
  normalizeCurrencySymbol,
  roundAmount,
} from '../utils/formatters.ts';
import {
  addMonthsClamped,
  computeSplitBoundaries,
  isValidCalendarDate,
  sanitizeDomain,
} from '../utils/subscriptions.ts';
import {
  GUEST_CURRENCY_STORAGE_KEY,
  GUEST_DISPLAY_NAME,
  GUEST_OWNER_ID,
  GUEST_REMINDER_DAYS_STORAGE_KEY,
  GUEST_STORAGE_KEY,
  type CreateAccountInput,
  type CreateEntryInput,
  type CreateEntryResult,
  type CreateSubscriptionInput,
  type CreateTransferInput,
  type CreateTransferResult,
  type FinanceRepository,
  type UpdateAccountInput,
  type UpdateEntryInput,
  type UpdateSubscriptionInput,
  type UpdateSubscriptionStatusInput,
  type UpsertSubscriptionOverrideInput,
  type WorkspaceFinanceSnapshot,
} from './financeRepository.ts';

const STORAGE_FULL_ERROR =
  'Browser local storage is full. Delete old entries or sign in to save your ledger to the server.';

const MAX_AMOUNT_CENTS = VALIDATION_LIMITS.MAX_AMOUNT * 100;

function centsToAmount(cents: number): number {
  const rounded = Math.round(cents);
  return rounded === 0 ? 0 : roundAmount(rounded / 100);
}

function amountToCents(amount: unknown, allowZero = false, allowNegative = false): number {
  const num = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(num)) {
    throw new Error('Please provide a valid amount.');
  }
  if (!allowNegative && num < 0) {
    throw new Error('Amount must be positive.');
  }
  if (!allowZero && num === 0) {
    throw new Error('Amount must be greater than 0.');
  }
  if (Math.abs(num) > VALIDATION_LIMITS.MAX_AMOUNT) {
    throw new Error('Amount exceeds the permitted limit.');
  }
  const cents = Math.round(num * 100);
  if (!allowZero && cents === 0) {
    throw new Error('Amount must be greater than 0.');
  }
  if (Math.abs(cents) > MAX_AMOUNT_CENTS) {
    throw new Error('Amount exceeds the permitted limit.');
  }
  return cents;
}

function entrySignedCents(type: EntryType, amountCents: number): number {
  const abs = Math.abs(Math.round(amountCents));
  return type === 'deposit' || type === 'transfer_in' ? abs : -abs;
}

function validateAccountName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH) {
    throw new Error(
      `Account name is required (max ${VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH} chars).`
    );
  }
  return name;
}

function validateCategory(value: unknown): AccountCategory {
  if (value === 'bank' || value === 'cash' || value === 'savings') {
    return value;
  }
  throw new Error('Invalid account category.');
}

function validateDate(value: unknown): string {
  if (typeof value !== 'string' || !VALIDATION_LIMITS.DATE_PATTERN.test(value)) {
    throw new Error('Date must be formatted as YYYY-MM-DD.');
  }
  return value;
}

function validateNote(value: unknown): string {
  const note = typeof value === 'string' ? value.trim() : '';
  if (note.length > VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH) {
    throw new Error(`Note cannot exceed ${VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH} characters.`);
  }
  return note;
}

function isSecurityError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'SecurityError'
  );
}

function isValidAccountRecord(value: unknown): value is FinanceAccount {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    rec.id.length > 0 &&
    rec.id.length <= VALIDATION_LIMITS.ID_MAX_LENGTH &&
    typeof rec.name === 'string' &&
    rec.name.trim().length > 0 &&
    rec.name.length <= VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH &&
    (rec.category === 'bank' || rec.category === 'cash' || rec.category === 'savings') &&
    rec.scope === 'personal' &&
    typeof rec.balance === 'number' &&
    Number.isFinite(rec.balance) &&
    typeof rec.createdAt === 'string' &&
    typeof rec.updatedAt === 'string'
  );
}

function isValidEntryRecord(value: unknown): value is LedgerEntry {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    rec.id.length > 0 &&
    rec.id.length <= VALIDATION_LIMITS.ID_MAX_LENGTH &&
    typeof rec.accountId === 'string' &&
    rec.accountId.length > 0 &&
    typeof rec.accountName === 'string' &&
    rec.scope === 'personal' &&
    (rec.type === 'deposit' ||
      rec.type === 'withdrawal' ||
      rec.type === 'transfer_in' ||
      rec.type === 'transfer_out') &&
    typeof rec.amount === 'number' &&
    Number.isFinite(rec.amount) &&
    rec.amount > 0 &&
    typeof rec.date === 'string' &&
    VALIDATION_LIMITS.DATE_PATTERN.test(rec.date) &&
    typeof rec.note === 'string' &&
    typeof rec.isTransfer === 'boolean' &&
    typeof rec.transferGroupId === 'string' &&
    typeof rec.counterpartyAccountId === 'string' &&
    typeof rec.counterpartyAccountName === 'string' &&
    typeof rec.createdAt === 'string' &&
    typeof rec.updatedAt === 'string'
  );
}

const VALID_FREQUENCIES = new Set<RecurrenceFrequency>([
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'yearly',
  'custom',
]);
const VALID_CUSTOM_UNITS = new Set<CustomRecurrenceUnit>(['days', 'weeks', 'months']);

function validateSubscriptionName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > VALIDATION_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH) {
    throw new Error(
      `Subscription name is required (max ${VALIDATION_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH} chars).`
    );
  }
  return name;
}

function validateCalendarDate(value: unknown, label = 'Date'): string {
  if (typeof value !== 'string' || !isValidCalendarDate(value)) {
    throw new Error(`${label} must be a valid YYYY-MM-DD calendar date.`);
  }
  return value;
}

function validateCurrencyCode(value: unknown): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : 'EUR';
  if (!VALIDATION_LIMITS.SUBSCRIPTION_CURRENCY_CODE_PATTERN.test(code)) {
    throw new Error('Currency code must be a 3-letter ISO code (e.g. EUR, USD).');
  }
  return code;
}

function validateCustomFxRate(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (
    !Number.isFinite(num) ||
    num <= 0 ||
    num > VALIDATION_LIMITS.SUBSCRIPTION_MAX_CUSTOM_FX_RATE
  ) {
    throw new Error(
      `Custom FX rate must be greater than 0 and at most ${VALIDATION_LIMITS.SUBSCRIPTION_MAX_CUSTOM_FX_RATE}.`
    );
  }
  return num;
}

function validateReminderDays(value: unknown): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const num = typeof value === 'number' ? value : Number(value);
  if (
    !Number.isInteger(num) ||
    num < 0 ||
    num > VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX
  ) {
    throw new Error(
      `Reminder lead time must be a whole number between 0 and ${VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX} days.`
    );
  }
  return num;
}

function validateWebsiteDomain(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw new Error('Invalid website domain.');
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  const clean = sanitizeDomain(trimmed);
  if (!clean) {
    throw new Error('Website domain must be a valid hostname (e.g. spotify.com).');
  }
  return clean;
}

function validateSubscriptionSpan(startDate: string, endDate: string): void {
  if (endDate < startDate) {
    throw new Error('End date must be on or after start date.');
  }
  const maxEndDate = addMonthsClamped(
    startDate,
    VALIDATION_LIMITS.SUBSCRIPTION_MAX_SPAN_YEARS * 12
  );
  if (endDate > maxEndDate) {
    throw new Error(
      `Subscription span cannot exceed ${VALIDATION_LIMITS.SUBSCRIPTION_MAX_SPAN_YEARS} years.`
    );
  }
}

function validateRecurrenceFields(
  kind: SubscriptionKind,
  frequency: unknown,
  customInterval: unknown,
  customUnit: unknown
): {
  frequency?: RecurrenceFrequency;
  customInterval?: number;
  customUnit?: CustomRecurrenceUnit;
} {
  if (kind === 'one_off') {
    return {
      frequency: undefined,
      customInterval: undefined,
      customUnit: undefined,
    };
  }
  if (typeof frequency !== 'string' || !VALID_FREQUENCIES.has(frequency as RecurrenceFrequency)) {
    throw new Error('Valid recurrence frequency is required for recurring subscriptions.');
  }
  const freq = frequency as RecurrenceFrequency;
  if (freq !== 'custom') {
    return {
      frequency: freq,
      customInterval: undefined,
      customUnit: undefined,
    };
  }
  const interval = typeof customInterval === 'number' ? customInterval : Number(customInterval);
  if (
    !Number.isInteger(interval) ||
    interval < VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MIN ||
    interval > VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MAX
  ) {
    throw new Error(
      `Custom interval must be a whole number between ${VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MIN} and ${VALIDATION_LIMITS.SUBSCRIPTION_CUSTOM_INTERVAL_MAX}.`
    );
  }
  if (
    typeof customUnit !== 'string' ||
    !VALID_CUSTOM_UNITS.has(customUnit as CustomRecurrenceUnit)
  ) {
    throw new Error('Custom recurrence unit must be days, weeks, or months.');
  }
  return {
    frequency: freq,
    customInterval: interval,
    customUnit: customUnit as CustomRecurrenceUnit,
  };
}

function isValidSubscriptionOverrideRecord(value: unknown): value is SubscriptionOverride {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    rec.id.length > 0 &&
    typeof rec.subscriptionId === 'string' &&
    rec.subscriptionId.length > 0 &&
    typeof rec.originalDate === 'string' &&
    isValidCalendarDate(rec.originalDate) &&
    (rec.action === 'skip' || rec.action === 'modify') &&
    (rec.overrideDate === undefined ||
      (typeof rec.overrideDate === 'string' && isValidCalendarDate(rec.overrideDate))) &&
    (rec.overrideAmount === undefined ||
      (typeof rec.overrideAmount === 'number' &&
        Number.isFinite(rec.overrideAmount) &&
        rec.overrideAmount > 0)) &&
    (rec.overrideNote === undefined || typeof rec.overrideNote === 'string') &&
    typeof rec.createdAt === 'string' &&
    typeof rec.updatedAt === 'string'
  );
}

function isValidSubscriptionRecord(value: unknown): value is SubscriptionItem {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.id === 'string' &&
    rec.id.length > 0 &&
    rec.id.length <= VALIDATION_LIMITS.ID_MAX_LENGTH &&
    typeof rec.name === 'string' &&
    rec.name.trim().length > 0 &&
    rec.name.length <= VALIDATION_LIMITS.SUBSCRIPTION_NAME_MAX_LENGTH &&
    rec.scope === 'personal' &&
    (rec.kind === 'recurring' || rec.kind === 'one_off') &&
    (rec.status === 'active' || rec.status === 'paused' || rec.status === 'cancelled') &&
    typeof rec.amount === 'number' &&
    Number.isFinite(rec.amount) &&
    rec.amount > 0 &&
    typeof rec.currencyCode === 'string' &&
    VALIDATION_LIMITS.SUBSCRIPTION_CURRENCY_CODE_PATTERN.test(rec.currencyCode) &&
    typeof rec.startDate === 'string' &&
    isValidCalendarDate(rec.startDate) &&
    typeof rec.endDate === 'string' &&
    isValidCalendarDate(rec.endDate) &&
    rec.endDate >= rec.startDate &&
    typeof rec.websiteDomain === 'string' &&
    typeof rec.note === 'string' &&
    Array.isArray(rec.overrides) &&
    rec.overrides.every(isValidSubscriptionOverrideRecord) &&
    typeof rec.createdAt === 'string' &&
    typeof rec.updatedAt === 'string'
  );
}

function isValidEnvelope(value: unknown): value is GuestStorageEnvelope {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  if (rec.schemaVersion !== 1) return false;
  if (
    typeof rec.syncId !== 'string' ||
    rec.syncId.length < 8 ||
    rec.syncId.length > VALIDATION_LIMITS.ID_MAX_LENGTH ||
    !VALIDATION_LIMITS.ID_PATTERN.test(rec.syncId)
  ) {
    return false;
  }
  if (typeof rec.updatedAt !== 'string') return false;
  if (!Array.isArray(rec.accounts) || !Array.isArray(rec.entries)) return false;
  if (!rec.accounts.every(isValidAccountRecord)) return false;
  if (!rec.entries.every(isValidEntryRecord)) return false;
  if (rec.subscriptions !== undefined) {
    if (!Array.isArray(rec.subscriptions)) return false;
    if (!rec.subscriptions.every(isValidSubscriptionRecord)) return false;
  }
  return true;
}

function createEmptyEnvelope(): GuestStorageEnvelope {
  return {
    schemaVersion: 1,
    syncId: crypto.randomUUID(),
    updatedAt: new Date().toISOString(),
    accounts: [],
    entries: [],
    subscriptions: [],
  };
}

function normalizeAccount(acc: FinanceAccount): FinanceAccount {
  return {
    id: acc.id,
    name: acc.name,
    category: acc.category,
    scope: 'personal',
    ownerId: GUEST_OWNER_ID,
    ownerName: GUEST_DISPLAY_NAME,
    familyId: '',
    balance: roundAmount(acc.balance),
    visibleToFamily: false,
    sharedFamilyId: '',
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
  };
}

function normalizeEntry(entry: LedgerEntry): LedgerEntry {
  return {
    id: entry.id,
    accountId: entry.accountId,
    accountName: entry.accountName,
    scope: 'personal',
    ownerId: GUEST_OWNER_ID,
    familyId: '',
    type: entry.type,
    amount: roundAmount(entry.amount),
    date: entry.date,
    note: entry.note,
    isTransfer: Boolean(entry.isTransfer),
    transferGroupId: entry.isTransfer ? entry.transferGroupId : '',
    counterpartyAccountId: entry.isTransfer ? entry.counterpartyAccountId : '',
    counterpartyAccountName: entry.isTransfer ? entry.counterpartyAccountName : '',
    createdByUid: GUEST_OWNER_ID,
    createdByName: GUEST_DISPLAY_NAME,
    visibleToFamily: false,
    sharedFamilyId: '',
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function normalizeSubscriptionOverride(ov: SubscriptionOverride): SubscriptionOverride {
  const isSkip = ov.action === 'skip';
  return {
    id: ov.id,
    subscriptionId: ov.subscriptionId,
    originalDate: ov.originalDate,
    action: ov.action,
    ...(isSkip
      ? {}
      : {
          ...(ov.overrideDate !== undefined ? { overrideDate: ov.overrideDate } : {}),
          ...(ov.overrideAmount !== undefined
            ? { overrideAmount: roundAmount(ov.overrideAmount) }
            : {}),
          ...(ov.overrideNote !== undefined ? { overrideNote: ov.overrideNote } : {}),
        }),
    createdAt: ov.createdAt,
    updatedAt: ov.updatedAt,
  };
}

function normalizeSubscription(sub: SubscriptionItem): SubscriptionItem {
  return {
    id: sub.id,
    name: sub.name,
    scope: 'personal',
    ownerId: GUEST_OWNER_ID,
    ownerName: GUEST_DISPLAY_NAME,
    familyId: '',
    kind: sub.kind,
    status: sub.status,
    amount: roundAmount(sub.amount),
    currencyCode: sub.currencyCode.toUpperCase(),
    ...(sub.customFxRate !== undefined ? { customFxRate: sub.customFxRate } : {}),
    ...(sub.kind === 'recurring' && sub.frequency ? { frequency: sub.frequency } : {}),
    ...(sub.kind === 'recurring' && sub.frequency === 'custom' && sub.customInterval !== undefined
      ? { customInterval: sub.customInterval }
      : {}),
    ...(sub.kind === 'recurring' && sub.frequency === 'custom' && sub.customUnit
      ? { customUnit: sub.customUnit }
      : {}),
    startDate: sub.startDate,
    endDate: sub.kind === 'one_off' ? sub.startDate : sub.endDate,
    websiteDomain: sanitizeDomain(sub.websiteDomain),
    ...(sub.reminderDaysBefore !== undefined
      ? { reminderDaysBefore: sub.reminderDaysBefore }
      : {}),
    note: sub.note,
    ...(sub.status !== 'active' && sub.statusChangedAt
      ? { statusChangedAt: sub.statusChangedAt }
      : {}),
    overrides: (sub.overrides ?? [])
      .map(normalizeSubscriptionOverride)
      .sort((a, b) => a.originalDate.localeCompare(b.originalDate)),
    createdAt: sub.createdAt,
    updatedAt: sub.updatedAt,
  };
}

function cloneSubscription(sub: SubscriptionItem): SubscriptionItem {
  return {
    ...sub,
    overrides: sub.overrides.map((ov) => ({ ...ov })),
  };
}

function parseStoredReminderDays(raw: string | null): number {
  if (raw === null) {
    return DEFAULT_REMINDER_DAYS;
  }
  const num = Number(raw);
  if (
    Number.isInteger(num) &&
    num >= 0 &&
    num <= VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX
  ) {
    return num;
  }
  return DEFAULT_REMINDER_DAYS;
}

export class LocalStorageRepository implements FinanceRepository {
  readonly mode = 'guest' as const;
  private storage: Storage | null = null;
  private envelope: GuestStorageEnvelope;
  private currencySymbol: string = DEFAULT_CURRENCY_SYMBOL;
  private defaultReminderDays: number = DEFAULT_REMINDER_DAYS;
  private _isStorageDegraded = false;
  private _hadCorruptedData = false;

  constructor(storage?: Storage) {
    this.envelope = createEmptyEnvelope();

    if (storage !== undefined) {
      this.storage = storage;
    } else {
      try {
        const ls = globalThis.localStorage;
        if (ls) {
          this.storage = ls;
        } else {
          this.storage = null;
          this._isStorageDegraded = true;
        }
      } catch {
        this.storage = null;
        this._isStorageDegraded = true;
      }
    }

    this.reloadFromStorage();
  }

  get isStorageDegraded(): boolean {
    return this._isStorageDegraded;
  }

  get hadCorruptedData(): boolean {
    return this._hadCorruptedData;
  }

  consumeCorruptedDataWarning(): boolean {
    const had = this._hadCorruptedData;
    this._hadCorruptedData = false;
    return had;
  }

  getCurrencySymbol(): string {
    return this.currencySymbol;
  }

  setCurrencySymbol(symbol: string): string {
    const trimmed = typeof symbol === 'string' ? symbol.trim() : '';
    if (!isValidCurrencySymbol(trimmed)) {
      throw new Error(
        'Currency symbol must be 1–5 valid non-numeric characters (e.g. €, $, £, CHF).'
      );
    }

    if (this.storage) {
      try {
        this.storage.setItem(GUEST_CURRENCY_STORAGE_KEY, trimmed);
      } catch (error) {
        if (isSecurityError(error)) {
          this.storage = null;
          this._isStorageDegraded = true;
        }
        // Keep in-memory preference updated even when browser storage is restricted/full
      }
    }

    this.currencySymbol = trimmed;
    return trimmed;
  }

  getDefaultReminderDays(): number {
    return this.defaultReminderDays;
  }

  setDefaultReminderDays(days: number): number {
    const validated = validateReminderDays(days);
    if (validated === undefined) {
      throw new Error(
        `Reminder lead time must be a whole number between 0 and ${VALIDATION_LIMITS.SUBSCRIPTION_REMINDER_DAYS_MAX} days.`
      );
    }

    if (this.storage) {
      try {
        this.storage.setItem(GUEST_REMINDER_DAYS_STORAGE_KEY, String(validated));
      } catch (error) {
        if (isSecurityError(error)) {
          this.storage = null;
          this._isStorageDegraded = true;
        }
      }
    }

    this.defaultReminderDays = validated;
    return validated;
  }

  reloadFromStorage(): void {
    if (!this.storage) {
      return;
    }

    let raw: string | null = null;
    let rawCurrency: string | null = null;
    let rawReminderDays: string | null = null;
    try {
      raw = this.storage.getItem(GUEST_STORAGE_KEY);
      rawCurrency = this.storage.getItem(GUEST_CURRENCY_STORAGE_KEY);
      rawReminderDays = this.storage.getItem(GUEST_REMINDER_DAYS_STORAGE_KEY);
    } catch (error) {
      if (isSecurityError(error)) {
        this.storage = null;
        this._isStorageDegraded = true;
        return;
      }
      this.storage = null;
      this._isStorageDegraded = true;
      return;
    }

    this.currencySymbol = normalizeCurrencySymbol(rawCurrency);
    this.defaultReminderDays = parseStoredReminderDays(rawReminderDays);

    if (raw === null) {
      this.envelope = createEmptyEnvelope();
      return;
    }

    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isValidEnvelope(parsed)) {
        throw new Error('Invalid guest storage schema.');
      }
      this.envelope = {
        schemaVersion: 1,
        syncId: parsed.syncId,
        updatedAt: parsed.updatedAt,
        accounts: parsed.accounts.map(normalizeAccount),
        entries: parsed.entries.map(normalizeEntry),
        subscriptions: (parsed.subscriptions ?? []).map(normalizeSubscription),
      };
    } catch {
      this._hadCorruptedData = true;
      this.envelope = createEmptyEnvelope();
      try {
        this.storage.removeItem(GUEST_STORAGE_KEY);
      } catch {
        // Ignore cleanup errors on corrupted key removal
      }
    }
  }

  private cloneEnvelope(): GuestStorageEnvelope {
    return {
      schemaVersion: 1,
      syncId: this.envelope.syncId,
      updatedAt: this.envelope.updatedAt,
      accounts: this.envelope.accounts.map((a) => ({ ...a })),
      entries: this.envelope.entries.map((e) => ({ ...e })),
      subscriptions: (this.envelope.subscriptions ?? []).map(cloneSubscription),
    };
  }

  private commitEnvelope(next: GuestStorageEnvelope): void {
    const stamped: GuestStorageEnvelope = {
      ...next,
      subscriptions: next.subscriptions ?? [],
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
    };

    if (this.storage) {
      try {
        this.storage.setItem(GUEST_STORAGE_KEY, JSON.stringify(stamped));
      } catch {
        throw new Error(STORAGE_FULL_ERROR);
      }
    }

    this.envelope = stamped;
  }

  hasGuestData(): boolean {
    return (
      this.envelope.accounts.length > 0 ||
      this.envelope.entries.length > 0 ||
      (this.envelope.subscriptions?.length ?? 0) > 0
    );
  }

  getGuestSummary(): GuestDataSummary {
    const totalCents = this.envelope.accounts.reduce(
      (sum, acc) => sum + Math.round(acc.balance * 100),
      0
    );
    return {
      accountCount: this.envelope.accounts.length,
      entryCount: this.envelope.entries.length,
      subscriptionCount: (this.envelope.subscriptions ?? []).length,
      totalBalance: centsToAmount(totalCents),
      isStorageDegraded: this._isStorageDegraded,
    };
  }

  getSyncPayload(): GuestSyncRequest | null {
    if (!this.hasGuestData()) {
      return null;
    }

    const accounts: GuestAccountSyncInput[] = this.envelope.accounts.map((acc) => ({
      clientId: acc.id,
      name: acc.name,
      category: acc.category,
      balance: roundAmount(acc.balance),
      createdAt: acc.createdAt,
      updatedAt: acc.updatedAt,
    }));

    const entries: GuestEntrySyncInput[] = this.envelope.entries.map((entry) => ({
      clientId: entry.id,
      accountClientId: entry.accountId,
      type: entry.type,
      amount: roundAmount(entry.amount),
      date: entry.date,
      note: entry.note,
      isTransfer: Boolean(entry.isTransfer),
      transferGroupClientId: entry.isTransfer ? entry.transferGroupId : '',
      counterpartyAccountClientId: entry.isTransfer ? entry.counterpartyAccountId : '',
      counterpartyAccountName: entry.isTransfer ? entry.counterpartyAccountName : '',
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
    }));

    const subscriptions: GuestSubscriptionSyncInput[] = (this.envelope.subscriptions ?? []).map(
      (sub) => ({
        clientId: sub.id,
        name: sub.name,
        kind: sub.kind,
        status: sub.status,
        amount: roundAmount(sub.amount),
        currencyCode: sub.currencyCode,
        ...(sub.customFxRate !== undefined ? { customFxRate: sub.customFxRate } : {}),
        ...(sub.frequency !== undefined ? { frequency: sub.frequency } : {}),
        ...(sub.customInterval !== undefined ? { customInterval: sub.customInterval } : {}),
        ...(sub.customUnit !== undefined ? { customUnit: sub.customUnit } : {}),
        startDate: sub.startDate,
        endDate: sub.endDate,
        websiteDomain: sub.websiteDomain,
        ...(sub.reminderDaysBefore !== undefined
          ? { reminderDaysBefore: sub.reminderDaysBefore }
          : {}),
        note: sub.note,
        ...(sub.statusChangedAt !== undefined ? { statusChangedAt: sub.statusChangedAt } : {}),
        overrides: sub.overrides.map((ov) => ({
          originalDate: ov.originalDate,
          action: ov.action,
          ...(ov.overrideDate !== undefined ? { overrideDate: ov.overrideDate } : {}),
          ...(ov.overrideAmount !== undefined
            ? { overrideAmount: roundAmount(ov.overrideAmount) }
            : {}),
          ...(ov.overrideNote !== undefined ? { overrideNote: ov.overrideNote } : {}),
          createdAt: ov.createdAt,
          updatedAt: ov.updatedAt,
        })),
        createdAt: sub.createdAt,
        updatedAt: sub.updatedAt,
      })
    );

    return {
      syncId: this.envelope.syncId,
      accounts,
      entries,
      subscriptions,
    };
  }

  clearGuestData(): void {
    if (this.storage) {
      try {
        this.storage.removeItem(GUEST_STORAGE_KEY);
      } catch {
        // Ignore removal errors; reset in-memory state cleanly
      }
    }
    this.envelope = createEmptyEnvelope();
  }

  async getWorkspaceData(): Promise<WorkspaceFinanceSnapshot> {
    const personalAccounts = this.envelope.accounts
      .map((a) => ({ ...a }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    const personalEntries = this.envelope.entries
      .map((e) => ({ ...e }))
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
      );

    const personalSubscriptions = (this.envelope.subscriptions ?? [])
      .map(cloneSubscription)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

    return {
      profile: null,
      family: null,
      personalAccounts,
      familyAccounts: [],
      sharedPersonalAccounts: [],
      personalEntries,
      familyEntries: [],
      sharedPersonalEntries: [],
      personalSubscriptions,
      familySubscriptions: [],
      allUsers: [],
    };
  }

  async createAccount(input: CreateAccountInput): Promise<{ account: FinanceAccount }> {
    const name = validateAccountName(input.name);
    const category = validateCategory(input.category);

    if (input.scope === 'family') {
      throw new Error('Sign in or create an account to use Family workspaces.');
    }
    if (input.scope !== 'personal') {
      throw new Error('Invalid workspace scope.');
    }

    const initialCents = amountToCents(input.initialBalance ?? 0, true, true);
    const next = this.cloneEnvelope();

    if (next.accounts.length >= VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS) {
      throw new Error(
        `Guest Mode supports up to ${VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS} local accounts. Sign in to add more.`
      );
    }
    if (initialCents !== 0 && next.entries.length >= VALIDATION_LIMITS.SYNC_MAX_ENTRIES) {
      throw new Error(
        `Guest Mode supports up to ${VALIDATION_LIMITS.SYNC_MAX_ENTRIES} local ledger entries. Sign in to add more.`
      );
    }

    const now = new Date().toISOString();
    const account: FinanceAccount = {
      id: crypto.randomUUID(),
      name,
      category,
      scope: 'personal',
      ownerId: GUEST_OWNER_ID,
      ownerName: GUEST_DISPLAY_NAME,
      familyId: '',
      balance: centsToAmount(initialCents),
      visibleToFamily: false,
      sharedFamilyId: '',
      createdAt: now,
      updatedAt: now,
    };

    next.accounts.push(account);

    if (initialCents !== 0) {
      const openingEntry: LedgerEntry = {
        id: crypto.randomUUID(),
        accountId: account.id,
        accountName: account.name,
        scope: 'personal',
        ownerId: GUEST_OWNER_ID,
        familyId: '',
        type: initialCents > 0 ? 'deposit' : 'withdrawal',
        amount: centsToAmount(Math.abs(initialCents)),
        date: getTodayDateString(),
        note: 'Opening account balance',
        isTransfer: false,
        transferGroupId: '',
        counterpartyAccountId: '',
        counterpartyAccountName: '',
        createdByUid: GUEST_OWNER_ID,
        createdByName: GUEST_DISPLAY_NAME,
        visibleToFamily: false,
        sharedFamilyId: '',
        createdAt: now,
        updatedAt: now,
      };
      next.entries.push(openingEntry);
    }

    this.commitEnvelope(next);
    return { account: { ...account } };
  }

  async updateAccount(
    accountId: string,
    input: UpdateAccountInput
  ): Promise<{ account: FinanceAccount }> {
    const next = this.cloneEnvelope();
    const existing = next.accounts.find((a) => a.id === accountId);
    if (!existing) {
      throw new Error('Account not found.');
    }

    const prevName = existing.name;
    const nextName =
      input.name !== undefined ? validateAccountName(input.name) : existing.name;
    const nextCategory =
      input.category !== undefined ? validateCategory(input.category) : existing.category;

    const now = new Date().toISOString();
    existing.name = nextName;
    existing.category = nextCategory;
    existing.visibleToFamily = false;
    existing.sharedFamilyId = '';
    existing.updatedAt = now;

    if (nextName !== prevName) {
      for (const entry of next.entries) {
        let touched = false;
        if (entry.accountId === accountId) {
          entry.accountName = nextName;
          touched = true;
        }
        if (entry.counterpartyAccountId === accountId) {
          entry.counterpartyAccountName = nextName;
          touched = true;
        }
        if (touched) {
          entry.updatedAt = now;
        }
      }
    }

    this.commitEnvelope(next);
    return { account: { ...existing } };
  }

  async deleteAccount(accountId: string): Promise<{ ok: boolean }> {
    const next = this.cloneEnvelope();
    const accountIndex = next.accounts.findIndex((a) => a.id === accountId);
    if (accountIndex === -1) {
      throw new Error('Account not found.');
    }

    const now = new Date().toISOString();
    next.accounts.splice(accountIndex, 1);

    const survivingEntries: LedgerEntry[] = [];
    for (const entry of next.entries) {
      if (entry.accountId === accountId) {
        continue;
      }
      if (entry.counterpartyAccountId === accountId) {
        entry.counterpartyAccountId = '';
        entry.updatedAt = now;
      }
      survivingEntries.push(entry);
    }
    next.entries = survivingEntries;

    this.commitEnvelope(next);
    return { ok: true };
  }

  async createEntry(input: CreateEntryInput): Promise<CreateEntryResult> {
    const accountId = typeof input.accountId === 'string' ? input.accountId : '';
    if (!accountId) {
      throw new Error('Target account is required.');
    }
    const date = validateDate(input.date);
    const note = validateNote(input.note);
    const hasTargetBalance =
      input.targetBalance !== undefined && input.targetBalance !== null;

    const next = this.cloneEnvelope();
    if (next.entries.length >= VALIDATION_LIMITS.SYNC_MAX_ENTRIES) {
      throw new Error(
        `Guest Mode supports up to ${VALIDATION_LIMITS.SYNC_MAX_ENTRIES} local ledger entries. Sign in to add more.`
      );
    }

    const acc = next.accounts.find((a) => a.id === accountId);
    if (!acc) {
      throw new Error('Target account not found.');
    }

    const currentCents = Math.round(acc.balance * 100);
    let resolvedType: 'deposit' | 'withdrawal';
    let resolvedAmountCents: number;
    let nextBalanceCents: number;

    if (hasTargetBalance) {
      const targetCents = amountToCents(input.targetBalance, true, true);
      const deltaCents = targetCents - currentCents;
      if (deltaCents === 0) {
        throw new Error('Account balance already matches the entered total.');
      }
      if (Math.abs(deltaCents) > MAX_AMOUNT_CENTS) {
        throw new Error('Calculated balance adjustment exceeds the single-entry limit.');
      }
      resolvedType = deltaCents > 0 ? 'deposit' : 'withdrawal';
      resolvedAmountCents = Math.abs(deltaCents);
      nextBalanceCents = targetCents;
    } else {
      if (input.type !== 'deposit' && input.type !== 'withdrawal') {
        throw new Error('Entry type must be deposit or withdrawal.');
      }
      resolvedType = input.type;
      resolvedAmountCents = amountToCents(input.amount, false, false);
      nextBalanceCents = currentCents + entrySignedCents(resolvedType, resolvedAmountCents);
    }

    if (Math.abs(nextBalanceCents) > MAX_AMOUNT_CENTS) {
      throw new Error('Resulting account balance exceeds permitted bounds.');
    }

    const now = new Date().toISOString();
    const entry: LedgerEntry = {
      id: crypto.randomUUID(),
      accountId: acc.id,
      accountName: acc.name,
      scope: 'personal',
      ownerId: GUEST_OWNER_ID,
      familyId: '',
      type: resolvedType,
      amount: centsToAmount(resolvedAmountCents),
      date,
      note,
      isTransfer: false,
      transferGroupId: '',
      counterpartyAccountId: '',
      counterpartyAccountName: '',
      createdByUid: GUEST_OWNER_ID,
      createdByName: GUEST_DISPLAY_NAME,
      visibleToFamily: false,
      sharedFamilyId: '',
      createdAt: now,
      updatedAt: now,
    };

    acc.balance = centsToAmount(nextBalanceCents);
    acc.updatedAt = now;
    next.entries.push(entry);

    this.commitEnvelope(next);

    return {
      entry: { ...entry },
      accountName: acc.name,
      nextBalance: centsToAmount(nextBalanceCents),
      signedDelta: centsToAmount(nextBalanceCents - currentCents),
      resolvedType,
      resolvedAmount: centsToAmount(resolvedAmountCents),
    };
  }

  async updateEntry(entryId: string, input: UpdateEntryInput): Promise<{ ok: boolean }> {
    const newAmountCents = amountToCents(input.amount, false, false);
    const date = validateDate(input.date);
    const note = validateNote(input.note);

    const next = this.cloneEnvelope();
    const entry = next.entries.find((e) => e.id === entryId);
    if (!entry) {
      throw new Error('Ledger entry not found.');
    }

    const now = new Date().toISOString();

    if (entry.isTransfer && entry.transferGroupId) {
      const sibling = next.entries.find(
        (e) => e.transferGroupId === entry.transferGroupId && e.id !== entry.id
      );

      const entryAcc = next.accounts.find((a) => a.id === entry.accountId);
      const entryDiff =
        entrySignedCents(entry.type, newAmountCents) -
        entrySignedCents(entry.type, Math.round(entry.amount * 100));

      let nextEntryAccCents: number | null = null;
      if (entryAcc) {
        nextEntryAccCents = Math.round(entryAcc.balance * 100) + entryDiff;
        if (Math.abs(nextEntryAccCents) > MAX_AMOUNT_CENTS) {
          throw new Error('Resulting account balance exceeds permitted bounds.');
        }
      }

      const siblingAcc = sibling
        ? next.accounts.find((a) => a.id === sibling.accountId)
        : undefined;
      let nextSiblingAccCents: number | null = null;
      if (sibling && siblingAcc) {
        const sibDiff =
          entrySignedCents(sibling.type, newAmountCents) -
          entrySignedCents(sibling.type, Math.round(sibling.amount * 100));
        nextSiblingAccCents = Math.round(siblingAcc.balance * 100) + sibDiff;
        if (Math.abs(nextSiblingAccCents) > MAX_AMOUNT_CENTS) {
          throw new Error('Resulting account balance exceeds permitted bounds.');
        }
      }

      entry.amount = centsToAmount(newAmountCents);
      entry.date = date;
      entry.note = note;
      entry.updatedAt = now;

      if (entryAcc && nextEntryAccCents !== null) {
        entryAcc.balance = centsToAmount(nextEntryAccCents);
        entryAcc.updatedAt = now;
      }

      if (sibling) {
        sibling.amount = centsToAmount(newAmountCents);
        sibling.date = date;
        sibling.note = note;
        sibling.updatedAt = now;
        if (siblingAcc && nextSiblingAccCents !== null) {
          siblingAcc.balance = centsToAmount(nextSiblingAccCents);
          siblingAcc.updatedAt = now;
        }
      }
    } else {
      if (input.type !== 'deposit' && input.type !== 'withdrawal') {
        throw new Error('Entry type must be deposit or withdrawal.');
      }

      const acc = next.accounts.find((a) => a.id === entry.accountId);
      if (!acc) {
        throw new Error('Associated account not found.');
      }

      const diff =
        entrySignedCents(input.type, newAmountCents) -
        entrySignedCents(entry.type, Math.round(entry.amount * 100));
      const nextBalanceCents = Math.round(acc.balance * 100) + diff;
      if (Math.abs(nextBalanceCents) > MAX_AMOUNT_CENTS) {
        throw new Error('Resulting account balance exceeds permitted bounds.');
      }

      entry.type = input.type;
      entry.amount = centsToAmount(newAmountCents);
      entry.date = date;
      entry.note = note;
      entry.updatedAt = now;

      acc.balance = centsToAmount(nextBalanceCents);
      acc.updatedAt = now;
    }

    this.commitEnvelope(next);
    return { ok: true };
  }

  async deleteEntry(entryId: string): Promise<{ ok: boolean }> {
    const next = this.cloneEnvelope();
    const entry = next.entries.find((e) => e.id === entryId);
    if (!entry) {
      throw new Error('Ledger entry not found.');
    }

    const sibling =
      entry.isTransfer && entry.transferGroupId
        ? next.entries.find(
            (e) => e.transferGroupId === entry.transferGroupId && e.id !== entry.id
          )
        : undefined;

    const entryAcc = next.accounts.find((a) => a.id === entry.accountId);
    let nextEntryAccCents: number | null = null;
    if (entryAcc) {
      const reverse = -entrySignedCents(entry.type, Math.round(entry.amount * 100));
      nextEntryAccCents = Math.round(entryAcc.balance * 100) + reverse;
      if (Math.abs(nextEntryAccCents) > MAX_AMOUNT_CENTS) {
        throw new Error('Resulting account balance exceeds permitted bounds.');
      }
    }

    const siblingAcc = sibling
      ? next.accounts.find((a) => a.id === sibling.accountId)
      : undefined;
    let nextSiblingAccCents: number | null = null;
    if (sibling && siblingAcc) {
      const sibReverse = -entrySignedCents(sibling.type, Math.round(sibling.amount * 100));
      nextSiblingAccCents = Math.round(siblingAcc.balance * 100) + sibReverse;
      if (Math.abs(nextSiblingAccCents) > MAX_AMOUNT_CENTS) {
        throw new Error('Resulting account balance exceeds permitted bounds.');
      }
    }

    const now = new Date().toISOString();
    const idsToDelete = new Set<string>([entry.id]);
    if (sibling) {
      idsToDelete.add(sibling.id);
    }

    next.entries = next.entries.filter((e) => !idsToDelete.has(e.id));

    if (entryAcc && nextEntryAccCents !== null) {
      entryAcc.balance = centsToAmount(nextEntryAccCents);
      entryAcc.updatedAt = now;
    }
    if (siblingAcc && nextSiblingAccCents !== null) {
      siblingAcc.balance = centsToAmount(nextSiblingAccCents);
      siblingAcc.updatedAt = now;
    }

    this.commitEnvelope(next);
    return { ok: true };
  }

  async createTransfer(input: CreateTransferInput): Promise<CreateTransferResult> {
    const fromAccountId = typeof input.fromAccountId === 'string' ? input.fromAccountId : '';
    const toAccountId = typeof input.toAccountId === 'string' ? input.toAccountId : '';
    if (!fromAccountId || !toAccountId) {
      throw new Error('Source and destination accounts are required.');
    }
    if (fromAccountId === toAccountId) {
      throw new Error('Source and destination accounts must be different.');
    }

    const amountCents = amountToCents(input.amount, false, false);
    const date = validateDate(input.date);
    const note = validateNote(input.note);

    const next = this.cloneEnvelope();
    if (next.entries.length + 2 > VALIDATION_LIMITS.SYNC_MAX_ENTRIES) {
      throw new Error(
        `Guest Mode supports up to ${VALIDATION_LIMITS.SYNC_MAX_ENTRIES} local ledger entries. Sign in to add more.`
      );
    }

    const fromAcc = next.accounts.find((a) => a.id === fromAccountId);
    const toAcc = next.accounts.find((a) => a.id === toAccountId);
    if (!fromAcc || !toAcc) {
      throw new Error('Source or destination account not found.');
    }

    const nextFromCents = Math.round(fromAcc.balance * 100) - amountCents;
    const nextToCents = Math.round(toAcc.balance * 100) + amountCents;
    if (Math.abs(nextFromCents) > MAX_AMOUNT_CENTS || Math.abs(nextToCents) > MAX_AMOUNT_CENTS) {
      throw new Error('Resulting account balance exceeds permitted bounds.');
    }

    const now = new Date().toISOString();
    const transferGroupId = crypto.randomUUID();
    const amountValue = centsToAmount(amountCents);

    const outEntry: LedgerEntry = {
      id: crypto.randomUUID(),
      accountId: fromAcc.id,
      accountName: fromAcc.name,
      scope: 'personal',
      ownerId: GUEST_OWNER_ID,
      familyId: '',
      type: 'transfer_out',
      amount: amountValue,
      date,
      note: note || `Transfer to ${toAcc.name}`,
      isTransfer: true,
      transferGroupId,
      counterpartyAccountId: toAcc.id,
      counterpartyAccountName: toAcc.name,
      createdByUid: GUEST_OWNER_ID,
      createdByName: GUEST_DISPLAY_NAME,
      visibleToFamily: false,
      sharedFamilyId: '',
      createdAt: now,
      updatedAt: now,
    };

    const inEntry: LedgerEntry = {
      id: crypto.randomUUID(),
      accountId: toAcc.id,
      accountName: toAcc.name,
      scope: 'personal',
      ownerId: GUEST_OWNER_ID,
      familyId: '',
      type: 'transfer_in',
      amount: amountValue,
      date,
      note: note || `Transfer from ${fromAcc.name}`,
      isTransfer: true,
      transferGroupId,
      counterpartyAccountId: fromAcc.id,
      counterpartyAccountName: fromAcc.name,
      createdByUid: GUEST_OWNER_ID,
      createdByName: GUEST_DISPLAY_NAME,
      visibleToFamily: false,
      sharedFamilyId: '',
      createdAt: now,
      updatedAt: now,
    };

    fromAcc.balance = centsToAmount(nextFromCents);
    fromAcc.updatedAt = now;
    toAcc.balance = centsToAmount(nextToCents);
    toAcc.updatedAt = now;

    next.entries.push(outEntry, inEntry);
    this.commitEnvelope(next);

    return {
      fromName: fromAcc.name,
      toName: toAcc.name,
      amount: amountValue,
    };
  }

  async createSubscription(
    input: CreateSubscriptionInput
  ): Promise<{ subscription: SubscriptionItem }> {
    if (input.scope === 'family') {
      throw new Error('Sign in or create an account to use Family workspaces.');
    }
    if (input.scope !== 'personal') {
      throw new Error('Invalid workspace scope.');
    }

    const name = validateSubscriptionName(input.name);
    if (input.kind !== 'recurring' && input.kind !== 'one_off') {
      throw new Error('Subscription kind must be recurring or one_off.');
    }
    const amountCents = amountToCents(input.amount, false, false);
    const currencyCode = validateCurrencyCode(input.currencyCode);
    const customFxRate = validateCustomFxRate(input.customFxRate);
    const recurrence = validateRecurrenceFields(
      input.kind,
      input.frequency,
      input.customInterval,
      input.customUnit
    );
    const startDate = validateCalendarDate(input.startDate, 'Start date');
    const endDate =
      input.kind === 'one_off'
        ? startDate
        : validateCalendarDate(input.endDate, 'End date');
    validateSubscriptionSpan(startDate, endDate);
    const websiteDomain = validateWebsiteDomain(input.websiteDomain);
    const reminderDaysBefore = validateReminderDays(input.reminderDaysBefore);
    const note = validateNote(input.note ?? '');

    const next = this.cloneEnvelope();
    const subscriptions = next.subscriptions ?? [];
    if (subscriptions.length >= VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTIONS) {
      throw new Error(
        `Guest Mode supports up to ${VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTIONS} local subscriptions. Sign in to add more.`
      );
    }

    const now = new Date().toISOString();
    const subscription: SubscriptionItem = {
      id: crypto.randomUUID(),
      name,
      scope: 'personal',
      ownerId: GUEST_OWNER_ID,
      ownerName: GUEST_DISPLAY_NAME,
      familyId: '',
      kind: input.kind,
      status: 'active',
      amount: centsToAmount(amountCents),
      currencyCode,
      ...(customFxRate !== undefined ? { customFxRate } : {}),
      ...(recurrence.frequency !== undefined ? { frequency: recurrence.frequency } : {}),
      ...(recurrence.customInterval !== undefined
        ? { customInterval: recurrence.customInterval }
        : {}),
      ...(recurrence.customUnit !== undefined ? { customUnit: recurrence.customUnit } : {}),
      startDate,
      endDate,
      websiteDomain,
      ...(reminderDaysBefore !== undefined ? { reminderDaysBefore } : {}),
      note,
      overrides: [],
      createdAt: now,
      updatedAt: now,
    };

    subscriptions.push(subscription);
    next.subscriptions = subscriptions;
    this.commitEnvelope(next);

    return { subscription: cloneSubscription(subscription) };
  }

  async updateSubscription(
    subscriptionId: string,
    input: UpdateSubscriptionInput
  ): Promise<{ subscription: SubscriptionItem; splitSubscription?: SubscriptionItem }> {
    const next = this.cloneEnvelope();
    const subscriptions = next.subscriptions ?? [];
    const existing = subscriptions.find((s) => s.id === subscriptionId);
    if (!existing) {
      throw new Error('Subscription not found.');
    }
    if (input.scope !== undefined && input.scope !== 'personal') {
      throw new Error('Sign in or create an account to use Family workspaces.');
    }

    const editScope = existing.kind === 'one_off' ? 'all' : input.editScope ?? 'all';
    const now = new Date().toISOString();

    if (editScope === 'this') {
      const occurrenceDate = validateCalendarDate(input.occurrenceDate, 'Occurrence date');
      const overrideDate =
        input.startDate !== undefined
          ? (() => {
              const d = validateCalendarDate(input.startDate, 'Date');
              return d !== occurrenceDate ? d : undefined;
            })()
          : undefined;
      const overrideAmount =
        input.amount !== undefined
          ? (() => {
              const cents = amountToCents(input.amount, false, false);
              return cents !== Math.round(existing.amount * 100) ? centsToAmount(cents) : undefined;
            })()
          : undefined;
      const overrideNote =
        input.note !== undefined
          ? (() => {
              const n = validateNote(input.note);
              return n !== existing.note ? n : undefined;
            })()
          : undefined;

      const idx = existing.overrides.findIndex((o) => o.originalDate === occurrenceDate);
      if (idx === -1) {
        if (existing.overrides.length >= VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM) {
          throw new Error(
            `Maximum ${VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM} overrides per subscription reached.`
          );
        }
        existing.overrides.push({
          id: crypto.randomUUID(),
          subscriptionId: existing.id,
          originalDate: occurrenceDate,
          action: 'modify',
          ...(overrideDate !== undefined ? { overrideDate } : {}),
          ...(overrideAmount !== undefined ? { overrideAmount } : {}),
          ...(overrideNote !== undefined ? { overrideNote } : {}),
          createdAt: now,
          updatedAt: now,
        });
      } else {
        const prev = existing.overrides[idx];
        existing.overrides[idx] = {
          id: prev.id,
          subscriptionId: existing.id,
          originalDate: occurrenceDate,
          action: 'modify',
          ...(overrideDate !== undefined ? { overrideDate } : {}),
          ...(overrideAmount !== undefined ? { overrideAmount } : {}),
          ...(overrideNote !== undefined ? { overrideNote } : {}),
          createdAt: prev.createdAt,
          updatedAt: now,
        };
      }
      existing.overrides.sort((a, b) => a.originalDate.localeCompare(b.originalDate));
      existing.updatedAt = now;
      next.subscriptions = subscriptions;
      this.commitEnvelope(next);
      return { subscription: cloneSubscription(existing) };
    }

    // Build merged fields for 'all' or 'this_and_future'
    const nextKind: SubscriptionKind = input.kind ?? existing.kind;
    if (nextKind !== 'recurring' && nextKind !== 'one_off') {
      throw new Error('Subscription kind must be recurring or one_off.');
    }
    const nextName =
      input.name !== undefined ? validateSubscriptionName(input.name) : existing.name;
    const nextAmount =
      input.amount !== undefined
        ? centsToAmount(amountToCents(input.amount, false, false))
        : existing.amount;
    const nextCurrencyCode =
      input.currencyCode !== undefined
        ? validateCurrencyCode(input.currencyCode)
        : existing.currencyCode;
    const nextCustomFxRate =
      input.customFxRate !== undefined
        ? validateCustomFxRate(input.customFxRate)
        : existing.customFxRate;
    const nextRecurrence = validateRecurrenceFields(
      nextKind,
      input.frequency !== undefined ? input.frequency : existing.frequency,
      input.customInterval !== undefined ? input.customInterval : existing.customInterval,
      input.customUnit !== undefined ? input.customUnit : existing.customUnit
    );
    const nextWebsiteDomain =
      input.websiteDomain !== undefined
        ? validateWebsiteDomain(input.websiteDomain)
        : existing.websiteDomain;
    const nextReminderDaysBefore =
      input.reminderDaysBefore !== undefined
        ? validateReminderDays(input.reminderDaysBefore)
        : existing.reminderDaysBefore;
    const nextNote = input.note !== undefined ? validateNote(input.note) : existing.note;

    if (editScope === 'this_and_future') {
      if (existing.kind !== 'recurring') {
        throw new Error('Split edits are only supported for recurring subscriptions.');
      }
      const occurrenceDate = validateCalendarDate(input.occurrenceDate, 'Occurrence date');
      const boundaries = computeSplitBoundaries(existing, occurrenceDate);
      if (!boundaries.isValidTarget) {
        throw new Error('Occurrence date does not belong to this recurring series.');
      }

      const newStartDate =
        input.startDate !== undefined
          ? validateCalendarDate(input.startDate, 'Start date')
          : occurrenceDate;
      const newEndDate =
        nextKind === 'one_off'
          ? newStartDate
          : validateCalendarDate(input.endDate ?? existing.endDate, 'End date');
      validateSubscriptionSpan(newStartDate, newEndDate);

      if (boundaries.isFirstOccurrence) {
        existing.name = nextName;
        existing.kind = nextKind;
        existing.amount = nextAmount;
        existing.currencyCode = nextCurrencyCode;
        if (nextCustomFxRate !== undefined) {
          existing.customFxRate = nextCustomFxRate;
        } else {
          delete existing.customFxRate;
        }
        existing.frequency = nextRecurrence.frequency;
        existing.customInterval = nextRecurrence.customInterval;
        existing.customUnit = nextRecurrence.customUnit;
        existing.startDate = newStartDate;
        existing.endDate = newEndDate;
        existing.websiteDomain = nextWebsiteDomain;
        if (nextReminderDaysBefore !== undefined) {
          existing.reminderDaysBefore = nextReminderDaysBefore;
        } else {
          delete existing.reminderDaysBefore;
        }
        existing.note = nextNote;
        if (input.clearOverrides === true) {
          existing.overrides = [];
        } else {
          existing.overrides = existing.overrides.filter(
            (ov) => ov.originalDate >= newStartDate && ov.originalDate <= newEndDate
          );
        }
        existing.updatedAt = now;
        next.subscriptions = subscriptions;
        this.commitEnvelope(next);
        return { subscription: cloneSubscription(existing) };
      }

      if (subscriptions.length >= VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTIONS) {
        throw new Error(
          `Guest Mode supports up to ${VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTIONS} local subscriptions. Sign in to add more.`
        );
      }

      const newId = crypto.randomUUID();
      const priorOverrides: SubscriptionOverride[] = [];
      const movedOverrides: SubscriptionOverride[] = [];

      for (const ov of existing.overrides) {
        if (ov.originalDate < occurrenceDate) {
          priorOverrides.push(ov);
        } else if (input.clearOverrides !== true) {
          if (ov.originalDate >= newStartDate && ov.originalDate <= newEndDate) {
            movedOverrides.push({
              ...ov,
              subscriptionId: newId,
              updatedAt: now,
            });
          }
        }
      }

      existing.endDate = boundaries.previousOccurrenceDate!;
      existing.overrides = priorOverrides;
      existing.updatedAt = now;

      const splitSubscription: SubscriptionItem = {
        id: newId,
        name: nextName,
        scope: 'personal',
        ownerId: GUEST_OWNER_ID,
        ownerName: GUEST_DISPLAY_NAME,
        familyId: '',
        kind: nextKind,
        status: existing.status,
        amount: nextAmount,
        currencyCode: nextCurrencyCode,
        ...(nextCustomFxRate !== undefined ? { customFxRate: nextCustomFxRate } : {}),
        ...(nextRecurrence.frequency !== undefined ? { frequency: nextRecurrence.frequency } : {}),
        ...(nextRecurrence.customInterval !== undefined
          ? { customInterval: nextRecurrence.customInterval }
          : {}),
        ...(nextRecurrence.customUnit !== undefined
          ? { customUnit: nextRecurrence.customUnit }
          : {}),
        startDate: newStartDate,
        endDate: newEndDate,
        websiteDomain: nextWebsiteDomain,
        ...(nextReminderDaysBefore !== undefined
          ? { reminderDaysBefore: nextReminderDaysBefore }
          : {}),
        note: nextNote,
        ...(existing.statusChangedAt !== undefined
          ? { statusChangedAt: existing.statusChangedAt }
          : {}),
        overrides: movedOverrides.sort((a, b) => a.originalDate.localeCompare(b.originalDate)),
        createdAt: now,
        updatedAt: now,
      };

      subscriptions.push(splitSubscription);
      next.subscriptions = subscriptions;
      this.commitEnvelope(next);

      return {
        subscription: cloneSubscription(existing),
        splitSubscription: cloneSubscription(splitSubscription),
      };
    }

    // editScope === 'all'
    const newStartDate =
      input.startDate !== undefined
        ? validateCalendarDate(input.startDate, 'Start date')
        : existing.startDate;
    const newEndDate =
      nextKind === 'one_off'
        ? newStartDate
        : validateCalendarDate(input.endDate ?? existing.endDate, 'End date');
    validateSubscriptionSpan(newStartDate, newEndDate);

    existing.name = nextName;
    existing.kind = nextKind;
    existing.amount = nextAmount;
    existing.currencyCode = nextCurrencyCode;
    if (nextCustomFxRate !== undefined) {
      existing.customFxRate = nextCustomFxRate;
    } else {
      delete existing.customFxRate;
    }
    existing.frequency = nextRecurrence.frequency;
    existing.customInterval = nextRecurrence.customInterval;
    existing.customUnit = nextRecurrence.customUnit;
    existing.startDate = newStartDate;
    existing.endDate = newEndDate;
    existing.websiteDomain = nextWebsiteDomain;
    if (nextReminderDaysBefore !== undefined) {
      existing.reminderDaysBefore = nextReminderDaysBefore;
    } else {
      delete existing.reminderDaysBefore;
    }
    existing.note = nextNote;
    if (input.clearOverrides === true) {
      existing.overrides = [];
    } else {
      existing.overrides = existing.overrides.filter(
        (ov) => ov.originalDate >= newStartDate && ov.originalDate <= newEndDate
      );
    }
    existing.updatedAt = now;

    next.subscriptions = subscriptions;
    this.commitEnvelope(next);
    return { subscription: cloneSubscription(existing) };
  }

  async updateSubscriptionStatus(
    subscriptionId: string,
    input: UpdateSubscriptionStatusInput
  ): Promise<{ subscription: SubscriptionItem }> {
    if (
      input.status !== 'active' &&
      input.status !== 'paused' &&
      input.status !== 'cancelled'
    ) {
      throw new Error('Invalid subscription status.');
    }

    const next = this.cloneEnvelope();
    const subscriptions = next.subscriptions ?? [];
    const existing = subscriptions.find((s) => s.id === subscriptionId);
    if (!existing) {
      throw new Error('Subscription not found.');
    }

    const now = new Date().toISOString();
    existing.status = input.status as SubscriptionStatus;

    if (input.status === 'active') {
      existing.statusChangedAt = undefined;
    } else {
      existing.statusChangedAt = input.effectiveDate
        ? validateCalendarDate(input.effectiveDate, 'Effective date')
        : getTodayDateString();
      if (input.endDate !== undefined) {
        const endDate = validateCalendarDate(input.endDate, 'End date');
        if (endDate < existing.startDate) {
          throw new Error('End date must be on or after start date.');
        }
        existing.endDate = endDate;
      }
    }

    existing.updatedAt = now;
    next.subscriptions = subscriptions;
    this.commitEnvelope(next);
    return { subscription: cloneSubscription(existing) };
  }

  async upsertSubscriptionOverride(
    subscriptionId: string,
    input: UpsertSubscriptionOverrideInput
  ): Promise<{ subscription: SubscriptionItem }> {
    const originalDate = validateCalendarDate(input.originalDate, 'Original date');
    if (input.action !== 'skip' && input.action !== 'modify') {
      throw new Error('Override action must be skip or modify.');
    }

    const next = this.cloneEnvelope();
    const subscriptions = next.subscriptions ?? [];
    const existing = subscriptions.find((s) => s.id === subscriptionId);
    if (!existing) {
      throw new Error('Subscription not found.');
    }

    let overrideDate: string | undefined;
    let overrideAmount: number | undefined;
    let overrideNote: string | undefined;

    if (input.action === 'modify') {
      if (input.overrideDate !== undefined) {
        overrideDate = validateCalendarDate(input.overrideDate, 'Override date');
      }
      if (input.overrideAmount !== undefined) {
        overrideAmount = centsToAmount(amountToCents(input.overrideAmount, false, false));
      }
      if (input.overrideNote !== undefined) {
        overrideNote = validateNote(input.overrideNote);
      }
    }

    const now = new Date().toISOString();
    const idx = existing.overrides.findIndex((o) => o.originalDate === originalDate);
    if (idx === -1) {
      if (
        existing.overrides.length >= VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM
      ) {
        throw new Error(
          `Maximum ${VALIDATION_LIMITS.SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM} overrides per subscription reached.`
        );
      }
      existing.overrides.push({
        id: crypto.randomUUID(),
        subscriptionId: existing.id,
        originalDate,
        action: input.action,
        ...(overrideDate !== undefined ? { overrideDate } : {}),
        ...(overrideAmount !== undefined ? { overrideAmount } : {}),
        ...(overrideNote !== undefined ? { overrideNote } : {}),
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const prev = existing.overrides[idx];
      existing.overrides[idx] = {
        id: prev.id,
        subscriptionId: existing.id,
        originalDate,
        action: input.action,
        ...(overrideDate !== undefined ? { overrideDate } : {}),
        ...(overrideAmount !== undefined ? { overrideAmount } : {}),
        ...(overrideNote !== undefined ? { overrideNote } : {}),
        createdAt: prev.createdAt,
        updatedAt: now,
      };
    }

    existing.overrides.sort((a, b) => a.originalDate.localeCompare(b.originalDate));
    existing.updatedAt = now;
    next.subscriptions = subscriptions;
    this.commitEnvelope(next);
    return { subscription: cloneSubscription(existing) };
  }

  async deleteSubscriptionOverride(
    subscriptionId: string,
    originalDate: string
  ): Promise<{ subscription: SubscriptionItem }> {
    const validDate = validateCalendarDate(originalDate, 'Original date');
    const next = this.cloneEnvelope();
    const subscriptions = next.subscriptions ?? [];
    const existing = subscriptions.find((s) => s.id === subscriptionId);
    if (!existing) {
      throw new Error('Subscription not found.');
    }

    existing.overrides = existing.overrides.filter((o) => o.originalDate !== validDate);
    existing.updatedAt = new Date().toISOString();
    next.subscriptions = subscriptions;
    this.commitEnvelope(next);
    return { subscription: cloneSubscription(existing) };
  }

  async deleteSubscription(subscriptionId: string): Promise<{ ok: boolean }> {
    const next = this.cloneEnvelope();
    const subscriptions = next.subscriptions ?? [];
    const idx = subscriptions.findIndex((s) => s.id === subscriptionId);
    if (idx === -1) {
      throw new Error('Subscription not found.');
    }

    subscriptions.splice(idx, 1);
    next.subscriptions = subscriptions;
    this.commitEnvelope(next);
    return { ok: true };
  }
}
