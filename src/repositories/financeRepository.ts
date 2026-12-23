import type {
  AccountCategory,
  CustomRecurrenceUnit,
  FamilyWorkspace,
  FinanceAccount,
  LedgerEntry,
  RecurrenceFrequency,
  SubscriptionEditScope,
  SubscriptionItem,
  SubscriptionKind,
  SubscriptionOverrideAction,
  SubscriptionStatus,
  UserProfile,
  WorkspaceScope,
} from '../types/finance.ts';

export const GUEST_STORAGE_KEY = 'patrimoine_eur_guest_v1';
export const GUEST_CURRENCY_STORAGE_KEY = 'fintrack_currency_symbol_v1';
export const GUEST_REMINDER_DAYS_STORAGE_KEY = 'fintrack_reminder_days_v1';
export const GUEST_NOTIFIED_OCCURRENCES_KEY = 'fintrack_notified_subs_v1';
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
  personalSubscriptions: SubscriptionItem[];
  familySubscriptions: SubscriptionItem[];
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

export interface CreateSubscriptionInput {
  name: string;
  scope: WorkspaceScope;
  kind: SubscriptionKind;
  amount: number;
  currencyCode: string;
  customFxRate?: number;
  frequency?: RecurrenceFrequency;
  customInterval?: number;
  customUnit?: CustomRecurrenceUnit;
  startDate: string;
  endDate: string;
  websiteDomain?: string;
  reminderDaysBefore?: number;
  note?: string;
}

export type UpdateSubscriptionInput = Partial<
  Omit<CreateSubscriptionInput, 'scope' | 'customFxRate' | 'reminderDaysBefore'>
> & {
  customFxRate?: number | null;
  reminderDaysBefore?: number | null;
  editScope?: SubscriptionEditScope;
  occurrenceDate?: string;
  clearOverrides?: boolean;
};

export interface UpdateSubscriptionStatusInput {
  status: SubscriptionStatus;
  effectiveDate?: string;
  endDate?: string;
}

export interface UpsertSubscriptionOverrideInput {
  originalDate: string;
  action: SubscriptionOverrideAction;
  overrideDate?: string;
  overrideAmount?: number;
  overrideNote?: string;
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
  createSubscription(input: CreateSubscriptionInput): Promise<{ subscription: SubscriptionItem }>;
  updateSubscription(
    subscriptionId: string,
    input: UpdateSubscriptionInput
  ): Promise<{ subscription: SubscriptionItem; splitSubscription?: SubscriptionItem }>;
  updateSubscriptionStatus(
    subscriptionId: string,
    input: UpdateSubscriptionStatusInput
  ): Promise<{ subscription: SubscriptionItem }>;
  upsertSubscriptionOverride(
    subscriptionId: string,
    input: UpsertSubscriptionOverrideInput
  ): Promise<{ subscription: SubscriptionItem }>;
  deleteSubscriptionOverride(
    subscriptionId: string,
    originalDate: string
  ): Promise<{ subscription: SubscriptionItem }>;
  deleteSubscription(subscriptionId: string): Promise<{ ok: boolean }>;
}
