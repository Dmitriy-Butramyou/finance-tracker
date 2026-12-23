import { api } from '../api';
import type { FinanceAccount, SubscriptionItem } from '../types/finance';
import type {
  CreateAccountInput,
  CreateEntryInput,
  CreateEntryResult,
  CreateSubscriptionInput,
  CreateTransferInput,
  CreateTransferResult,
  FinanceRepository,
  UpdateAccountInput,
  UpdateEntryInput,
  UpdateSubscriptionInput,
  UpdateSubscriptionStatusInput,
  UpsertSubscriptionOverrideInput,
  WorkspaceFinanceSnapshot,
} from './financeRepository';

export class ApiRepository implements FinanceRepository {
  readonly mode = 'authenticated' as const;

  async getWorkspaceData(): Promise<WorkspaceFinanceSnapshot> {
    const state = await api.getState();
    return {
      ...state,
      personalSubscriptions: state.personalSubscriptions ?? [],
      familySubscriptions: state.familySubscriptions ?? [],
    };
  }

  async createAccount(input: CreateAccountInput): Promise<{ account: FinanceAccount }> {
    return api.createAccount(input);
  }

  async updateAccount(
    accountId: string,
    input: UpdateAccountInput
  ): Promise<{ account: FinanceAccount }> {
    return api.updateAccount(accountId, input);
  }

  async deleteAccount(accountId: string): Promise<{ ok: boolean }> {
    return api.deleteAccount(accountId);
  }

  async createEntry(input: CreateEntryInput): Promise<CreateEntryResult> {
    return api.createEntry(input);
  }

  async updateEntry(entryId: string, input: UpdateEntryInput): Promise<{ ok: boolean }> {
    return api.updateEntry(entryId, input);
  }

  async deleteEntry(entryId: string): Promise<{ ok: boolean }> {
    return api.deleteEntry(entryId);
  }

  async createTransfer(input: CreateTransferInput): Promise<CreateTransferResult> {
    return api.createTransfer(input);
  }

  async createSubscription(
    input: CreateSubscriptionInput
  ): Promise<{ subscription: SubscriptionItem }> {
    return api.createSubscription(input);
  }

  async updateSubscription(
    subscriptionId: string,
    input: UpdateSubscriptionInput
  ): Promise<{ subscription: SubscriptionItem; splitSubscription?: SubscriptionItem }> {
    return api.updateSubscription(subscriptionId, input);
  }

  async updateSubscriptionStatus(
    subscriptionId: string,
    input: UpdateSubscriptionStatusInput
  ): Promise<{ subscription: SubscriptionItem }> {
    return api.updateSubscriptionStatus(subscriptionId, input);
  }

  async upsertSubscriptionOverride(
    subscriptionId: string,
    input: UpsertSubscriptionOverrideInput
  ): Promise<{ subscription: SubscriptionItem }> {
    return api.upsertSubscriptionOverride(subscriptionId, input);
  }

  async deleteSubscriptionOverride(
    subscriptionId: string,
    originalDate: string
  ): Promise<{ subscription: SubscriptionItem }> {
    return api.deleteSubscriptionOverride(subscriptionId, originalDate);
  }

  async deleteSubscription(subscriptionId: string): Promise<{ ok: boolean }> {
    return api.deleteSubscription(subscriptionId);
  }
}
