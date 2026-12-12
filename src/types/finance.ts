export type UserRole = 'admin' | 'user';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type AccountCategory = 'bank' | 'cash' | 'savings';
export type WorkspaceScope = 'personal' | 'family';
export type WorkspaceView = 'personal' | 'family' | 'combined';
export type EntryType = 'deposit' | 'withdrawal' | 'transfer_in' | 'transfer_out';
export type TimeRange = '1M' | '3M' | '1Y' | 'ALL';

/**
 * Validation constants synchronized with server/migrations/001_init.sql & server/app.ts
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
  MAX_EUR_AMOUNT: 1_000_000_000,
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
