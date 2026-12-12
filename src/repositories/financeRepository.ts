import type {
  AccountCategory,
  FamilyWorkspace,
  FinanceAccount,
  LedgerEntry,
  UserProfile,
  WorkspaceScope,
} from '../types/finance.ts';

export const GUEST_STORAGE_KEY = 'patrimoine_eur_guest_v1';
export const GUEST_CURRENCY_STORAGE_KEY = 'fintrack_currency_symbol_v1';
export const GUEST_OWNER_ID = 'guest_local';
export const GUEST_DISPLAY_NAME = 'Guest (Local)';

export interface WorkspaceFinanceSnapshot {
  profile: UserProfile | null;
  family: FamilyWorkspace | null;
  personalAccounts: FinanceAccount[];
  familyAccounts: FinanceAccount[];
  sharedPersonalAccounts: FinanceAccount[];
  personalEntries: LedgerEntry[];
  familyEntries: LedgerEntry[];
  sharedPersonalEntries: LedgerEntry[];
  allUsers: UserProfile[];
}

export interface CreateAccountInput {
  name: string;
  category: AccountCategory;
  scope: WorkspaceScope;
  initialBalance: number;
  visibleToFamily: boolean;
}

export interface UpdateAccountInput {
  name?: string;
  category?: AccountCategory;
  visibleToFamily?: boolean;
}

export interface CreateEntryInput {
  accountId: string;
  type: 'deposit' | 'withdrawal';
  amount: number;
  date: string;
  note: string;
  targetBalance?: number;
}

export interface CreateEntryResult {
  entry: LedgerEntry;
  accountName: string;
  nextBalance: number;
  signedDelta: number;
  resolvedType: 'deposit' | 'withdrawal';
  resolvedAmount: number;
}

export interface UpdateEntryInput {
  type: 'deposit' | 'withdrawal';
  amount: number;
  date: string;
  note: string;
}

export interface CreateTransferInput {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  date: string;
  note: string;
}

export interface CreateTransferResult {
  fromName: string;
  toName: string;
  amount: number;
}

export interface FinanceRepository {
  readonly mode: 'guest' | 'authenticated';
  getWorkspaceData(): Promise<WorkspaceFinanceSnapshot>;
  createAccount(input: CreateAccountInput): Promise<{ account: FinanceAccount }>;
  updateAccount(accountId: string, input: UpdateAccountInput): Promise<{ account: FinanceAccount }>;
  deleteAccount(accountId: string): Promise<{ ok: boolean }>;
  createEntry(input: CreateEntryInput): Promise<CreateEntryResult>;
  updateEntry(entryId: string, input: UpdateEntryInput): Promise<{ ok: boolean }>;
  deleteEntry(entryId: string): Promise<{ ok: boolean }>;
  createTransfer(input: CreateTransferInput): Promise<CreateTransferResult>;
}
