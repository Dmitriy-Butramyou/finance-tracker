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
} as const;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  status: ApprovalStatus;
  familyId: string;
  currencySymbol: string;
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

export interface GuestSyncRequest {
  syncId: string;
  accounts: GuestAccountSyncInput[];
  entries: GuestEntrySyncInput[];
}

export interface GuestSyncResponse {
  ok: true;
  alreadySynced: boolean;
  accountsImported: number;
  entriesImported: number;
  accountIdMap: Record<string, string>;
}

export interface GuestStorageEnvelope {
  schemaVersion: 1;
  syncId: string;
  updatedAt: string;
  accounts: FinanceAccount[];
  entries: LedgerEntry[];
}

export interface GuestDataSummary {
  accountCount: number;
  entryCount: number;
  totalBalance: number;
  isStorageDegraded: boolean;
}
