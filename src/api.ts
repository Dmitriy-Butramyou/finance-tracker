import type {
  AccountCategory,
  ApprovalStatus,
  AuthProvidersResponse,
  FamilyWorkspace,
  FinanceAccount,
  FxRatesSnapshot,
  GuestSyncRequest,
  GuestSyncResponse,
  LedgerEntry,
  SubscriptionItem,
  UserProfile,
  UserRole,
  WorkspaceScope,
} from './types/finance';
import type {
  CreateSubscriptionInput,
  UpdateSubscriptionInput,
  UpdateSubscriptionStatusInput,
  UpsertSubscriptionOverrideInput,
} from './repositories/financeRepository';

export interface WorkspaceStateResponse {
  profile: UserProfile;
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

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (init.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-Requested-With', 'fetch');
  }

  const response = await fetch(path, {
    ...init,
    method,
    headers,
    credentials: 'same-origin',
  });

  const text = await response.text();
  let json: Record<string, unknown> | null = null;
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }

  if (!response.ok) {
    const message =
      (json && typeof json.error === 'string' && json.error) ||
      `Request failed with status ${response.status}.`;
    throw new ApiError(response.status, message);
  }

  return (json ?? {}) as T;
}

export const api = {
  getAuthProviders: () => request<AuthProvidersResponse>('/api/auth/providers'),

  getMe: () => request<{ user: UserProfile | null }>('/api/auth/me'),

  register: (data: {
    email: string;
    password: string;
    displayName: string;
    currencySymbol?: string;
  }) =>
    request<{ user: UserProfile }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  login: (data: { email: string; password: string }) =>
    request<{ user: UserProfile }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  logout: () =>
    request<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  getState: () => request<WorkspaceStateResponse>('/api/state'),

  createAccount: (data: {
    name: string;
    category: AccountCategory;
    scope: WorkspaceScope;
    initialBalance: number;
    visibleToFamily: boolean;
  }) =>
    request<{ account: FinanceAccount }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateAccount: (
    accountId: string,
    data: {
      name?: string;
      category?: AccountCategory;
      visibleToFamily?: boolean;
    }
  ) =>
    request<{ account: FinanceAccount }>(`/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteAccount: (accountId: string) =>
    request<{ ok: boolean }>(`/api/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    }),

  createEntry: (data: {
    accountId: string;
    type: 'deposit' | 'withdrawal';
    amount: number;
    date: string;
    note: string;
    targetBalance?: number;
  }) =>
    request<{
      entry: LedgerEntry;
      accountName: string;
      nextBalance: number;
      signedDelta: number;
      resolvedType: 'deposit' | 'withdrawal';
      resolvedAmount: number;
    }>('/api/entries', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateEntry: (
    entryId: string,
    data: {
      type: 'deposit' | 'withdrawal';
      amount: number;
      date: string;
      note: string;
    }
  ) =>
    request<{ ok: boolean }>(`/api/entries/${encodeURIComponent(entryId)}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteEntry: (entryId: string) =>
    request<{ ok: boolean }>(`/api/entries/${encodeURIComponent(entryId)}`, {
      method: 'DELETE',
    }),

  createTransfer: (data: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    date: string;
    note: string;
  }) =>
    request<{ fromName: string; toName: string; amount: number }>('/api/transfers', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  createFamily: (name: string) =>
    request<{ family: { id: string; name: string; inviteCode: string } }>('/api/families', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  joinFamily: (inviteCode: string) =>
    request<{ family: { id: string; name: string } }>('/api/families/join', {
      method: 'POST',
      body: JSON.stringify({ inviteCode }),
    }),

  leaveFamily: () =>
    request<{ ok: boolean; familyName: string | null }>('/api/families/leave', {
      method: 'POST',
    }),

  adminUpdateUser: (targetUid: string, status: ApprovalStatus, role: UserRole) =>
    request<{ user: UserProfile }>(`/api/admin/users/${encodeURIComponent(targetUid)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, role }),
    }),

  updateProfile: (data: { displayName: string }) =>
    request<{ user: UserProfile }>('/api/user/profile', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updatePreferences: (data: { currencySymbol?: string; defaultReminderDays?: number }) =>
    request<{ user: UserProfile }>('/api/user/preferences', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updateEmail: (data: { email: string; currentPassword?: string }) =>
    request<{ user: UserProfile }>('/api/user/email', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  updatePassword: (data: { currentPassword?: string; newPassword: string }) =>
    request<{ ok: boolean; user: UserProfile }>('/api/user/password', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteUserAccount: () =>
    request<{ ok: boolean; deletedFamily: boolean }>('/api/user', {
      method: 'DELETE',
    }),

  syncGuestData: (payload: GuestSyncRequest) =>
    request<GuestSyncResponse>('/api/sync/guest-data', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getFxRates: () => request<FxRatesSnapshot>('/api/fx-rates'),

  createSubscription: (data: CreateSubscriptionInput) =>
    request<{ subscription: SubscriptionItem }>('/api/subscriptions', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateSubscription: (subscriptionId: string, data: UpdateSubscriptionInput) =>
    request<{ subscription: SubscriptionItem; splitSubscription?: SubscriptionItem }>(
      `/api/subscriptions/${encodeURIComponent(subscriptionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(data),
      }
    ),

  updateSubscriptionStatus: (subscriptionId: string, data: UpdateSubscriptionStatusInput) =>
    request<{ subscription: SubscriptionItem }>(
      `/api/subscriptions/${encodeURIComponent(subscriptionId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify(data),
      }
    ),

  upsertSubscriptionOverride: (subscriptionId: string, data: UpsertSubscriptionOverrideInput) =>
    request<{ subscription: SubscriptionItem }>(
      `/api/subscriptions/${encodeURIComponent(subscriptionId)}/overrides`,
      {
        method: 'POST',
        body: JSON.stringify(data),
      }
    ),

  deleteSubscriptionOverride: (subscriptionId: string, originalDate: string) =>
    request<{ subscription: SubscriptionItem }>(
      `/api/subscriptions/${encodeURIComponent(subscriptionId)}/overrides/${encodeURIComponent(originalDate)}`,
      {
        method: 'DELETE',
      }
    ),

  deleteSubscription: (subscriptionId: string) =>
    request<{ ok: boolean }>(`/api/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: 'DELETE',
    }),
};
