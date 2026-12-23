export type UserRole = 'admin' | 'user';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type AccountCategory = 'bank' | 'cash' | 'savings';
export type WorkspaceScope = 'personal' | 'family';
export type WorkspaceView = 'personal' | 'family' | 'combined';
export type EntryType = 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out';
export type TimeRange = '1M' | '3M' | '1Y' | 'ALL';
export type AuthMode = 'signin' | 'signup';

export interface AuthProvidersResponse {
  googleEnabled: boolean;
}

export const DEFAULT_CURRENCY_SYMBOL = '€' as const;
export const DEFAULT_REMINDER_DAYS = 3 as const;

export interface CurrencyPreset {
  symbol: string;
  code: string;
  label: string;
}

export const CURRENCY_PRESETS: readonly CurrencyPreset[] = [
  { symbol: '€', code: 'EUR', label: 'Euro' },
  { symbol: '$', code: 'USD', label: 'US Dollar' },
  { symbol: '£', code: 'GBP', label: 'British Pound' },
  { symbol: 'CHF', code: 'CHF', label: 'Swiss Franc' },
  { symbol: '¥', code: 'JPY', label: 'Yen / Yuan' },
  { symbol: 'CA$', code: 'CAD', label: 'Canadian Dollar' },
  { symbol: 'A$', code: 'AUD', label: 'Australian Dollar' },
  { symbol: 'zł', code: 'PLN', label: 'Polish Złoty' },
  { symbol: 'kr', code: 'SEK', label: 'Krona / Krone' },
  { symbol: '₹', code: 'INR', label: 'Indian Rupee' },
  { symbol: '₴', code: 'UAH', label: 'Ukrainian Hryvnia' },
  { symbol: '₺', code: 'TRY', label: 'Turkish Lira' },
  { symbol: 'R$', code: 'BRL', label: 'Brazilian Real' },
  { symbol: '₩', code: 'KRW', label: 'South Korean Won' },
] as const;

/**
 * Validation constants synchronized with server/migrations/ & server/app.ts
 */
export const VALIDATION_LIMITS = {
  ID_MAX_LENGTH: 128,
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  EMAIL_MAX_LENGTH: 254,
  EMAIL_PATTERN: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  PASSWORD_MIN_LENGTH: 8,
  PASSWORD_MAX_LENGTH: 128,
  DISPLAY_NAME_MAX_LENGTH: 100,
  FAMILY_ID_MAX_LENGTH: 64,
  FAMILY_NAME_MAX_LENGTH: 80,
  FAMILY_MAX_MEMBERS: 20,
  ACCOUNT_NAME_MAX_LENGTH: 80,
  ENTRY_NOTE_MAX_LENGTH: 280,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  CURRENCY_SYMBOL_MIN_LENGTH: 1,
  CURRENCY_SYMBOL_MAX_LENGTH: 5,
  CURRENCY_SYMBOL_PATTERN: /^[^\s\u0000-\u001F\u007F-\u009F0-9+<>"'`\\-]{1,5}$/u,
  MAX_AMOUNT: 1_000_000_000,
  SYNC_MAX_ACCOUNTS: 100,
  SYNC_MAX_ENTRIES: 5_000,
  SYNC_MAX_PAYLOAD_BYTES: 2 * 1024 * 1024,
  SUBSCRIPTION_NAME_MAX_LENGTH: 80,
  SUBSCRIPTION_DOMAIN_MAX_LENGTH: 120,
  SUBSCRIPTION_DOMAIN_PATTERN:
    /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i,
  SUBSCRIPTION_CURRENCY_CODE_PATTERN: /^[A-Z]{3}$/,
  SUBSCRIPTION_CUSTOM_INTERVAL_MIN: 1,
  SUBSCRIPTION_CUSTOM_INTERVAL_MAX: 365,
  SUBSCRIPTION_REMINDER_DAYS_MAX: 60,
  SUBSCRIPTION_MAX_SPAN_YEARS: 25,
  SUBSCRIPTION_MAX_CUSTOM_FX_RATE: 1_000_000,
  SYNC_MAX_SUBSCRIPTIONS: 500,
  SYNC_MAX_SUBSCRIPTION_OVERRIDES_PER_ITEM: 200,
} as const;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: ApprovalStatus;
  familyId: string;
  currencySymbol: string;
  defaultReminderDays: number;
  hasPassword: boolean;
  hasGoogle: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FamilyWorkspace {
  id: string;
  name: string;
  inviteCode: string;
  createdBy: string;
  memberIds: string[];
  memberNames: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FinanceAccount {
  id: string;
  name: string;
  category: AccountCategory;
  scope: WorkspaceScope;
  ownerId: string;
  ownerName?: string;
  familyId: string;
  balance: number;
  visibleToFamily?: boolean;
  sharedFamilyId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  accountId: string;
  accountName: string;
  scope: WorkspaceScope;
  ownerId: string;
  familyId: string;
  type: EntryType;
  amount: number;
  date: string;
  note: string;
  isTransfer: boolean;
  transferGroupId: string;
  counterpartyAccountId: string;
  counterpartyAccountName: string;
  createdByUid: string;
  createdByName: string;
  visibleToFamily?: boolean;
  sharedFamilyId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface BalanceHistoryPoint {
  date: string;
  label: string;
  balance: number;
}

export interface MonthlyGrowthPoint {
  monthKey: string;
  monthLabel: string;
  deposits: number;
  withdrawals: number;
  net: number;
}

export interface GuestAccountSyncInput {
  clientId: string;
  name: string;
  category: AccountCategory;
  balance: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface GuestEntrySyncInput {
  clientId: string;
  accountClientId: string;
  type: EntryType;
  amount: number;
  date: string;
  note: string;
  isTransfer: boolean;
  transferGroupClientId: string;
  counterpartyAccountClientId: string;
  counterpartyAccountName: string;
  createdAt?: string;
  updatedAt?: string;
}

export type SubscriptionKind = 'recurring' | 'one_off';
export type SubscriptionStatus = 'active' | 'paused' | 'cancelled';
export type RecurrenceFrequency =
  | 'weekly'
  | 'biweekly'
  | 'monthly'
  | 'quarterly'
  | 'yearly'
  | 'custom';
export type CustomRecurrenceUnit = 'days' | 'weeks' | 'months';
export type SubscriptionEditScope = 'this' | 'this_and_future' | 'all';
export type SubscriptionOverrideAction = 'skip' | 'modify';

export interface SubscriptionOverride {
  id: string;
  subscriptionId: string;
  originalDate: string; // YYYY-MM-DD
  action: SubscriptionOverrideAction;
  overrideDate?: string; // YYYY-MM-DD
  overrideAmount?: number; // positive rounded to 2 decimals
  overrideNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionItem {
  id: string;
  name: string;
  scope: WorkspaceScope;
  ownerId: string;
  ownerName?: string;
  familyId: string; // '' when scope === 'personal'
  kind: SubscriptionKind;
  status: SubscriptionStatus;
  amount: number; // positive rounded to 2 decimals
  currencyCode: string; // 3-letter uppercase ISO 4217, e.g. 'EUR', 'USD'
  customFxRate?: number; // 1 unit of currencyCode = customFxRate units of primary currency
  frequency?: RecurrenceFrequency; // required when kind === 'recurring'
  customInterval?: number; // 1..365, required when frequency === 'custom'
  customUnit?: CustomRecurrenceUnit; // required when frequency === 'custom'
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD (>= startDate; === startDate for one_off)
  websiteDomain: string; // '' or normalized lowercase hostname (e.g. 'spotify.com')
  reminderDaysBefore?: number; // 0..60; undefined inherits user's defaultReminderDays
  note: string;
  statusChangedAt?: string; // YYYY-MM-DD when paused/cancelled; undefined when active
  overrides: SubscriptionOverride[];
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionOccurrence {
  key: string; // `${subscriptionId}:${originalDate}`
  subscriptionId: string;
  subscription: SubscriptionItem;
  originalDate: string; // YYYY-MM-DD
  effectiveDate: string; // YYYY-MM-DD (overrideDate ?? originalDate)
  amount: number; // overrideAmount ?? subscription.amount
  currencyCode: string;
  normalizedAmount: number; // converted to primary currency, rounded via roundAmount()
  note: string; // overrideNote ?? subscription.note
  isOverridden: boolean;
  isMoved: boolean; // Boolean(overrideDate && overrideDate !== originalDate)
  isSkipped: boolean;
  reminderDue: boolean;
  daysUntilDue: number; // integer calendar days from todayDate to effectiveDate
}

export interface FxRatesSnapshot {
  base: 'EUR';
  rates: Record<string, number>; // 1 EUR = rates[CODE] CODE
  updatedAt: string; // ISO-8601
  source: 'live' | 'fallback';
}

export interface GuestSubscriptionOverrideSyncInput {
  originalDate: string;
  action: SubscriptionOverrideAction;
  overrideDate?: string;
  overrideAmount?: number;
  overrideNote?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface GuestSubscriptionSyncInput {
  clientId: string;
  name: string;
  kind: SubscriptionKind;
  status: SubscriptionStatus;
  amount: number;
  currencyCode: string;
  customFxRate?: number;
  frequency?: RecurrenceFrequency;
  customInterval?: number;
  customUnit?: CustomRecurrenceUnit;
  startDate: string;
  endDate: string;
  websiteDomain: string;
  reminderDaysBefore?: number;
  note: string;
  statusChangedAt?: string;
  overrides: GuestSubscriptionOverrideSyncInput[];
  createdAt?: string;
  updatedAt?: string;
}

export interface GuestSyncRequest {
  syncId: string;
  accounts: GuestAccountSyncInput[];
  entries: GuestEntrySyncInput[];
  subscriptions?: GuestSubscriptionSyncInput[];
}

export interface GuestSyncResponse {
  ok: true;
  alreadySynced: boolean;
  accountsImported: number;
  entriesImported: number;
  subscriptionsImported?: number;
  accountIdMap: Record<string, string>;
}

export interface GuestStorageEnvelope {
  schemaVersion: 1;
  syncId: string;
  updatedAt: string;
  accounts: FinanceAccount[];
  entries: LedgerEntry[];
  subscriptions?: SubscriptionItem[];
}

export interface GuestDataSummary {
  accountCount: number;
  entryCount: number;
  subscriptionCount?: number;
  totalBalance: number;
  isStorageDegraded: boolean;
}
