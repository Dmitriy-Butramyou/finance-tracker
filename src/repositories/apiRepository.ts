import { api } from '../api';
import type { FinanceAccount } from '../types/finance';
import type {
  CreateAccountInput,
  CreateEntryInput,
  CreateEntryResult,
  CreateTransferInput,
  CreateTransferResult,
  FinanceRepository,
  UpdateAccountInput,
  UpdateEntryInput,
  WorkspaceFinanceSnapshot,
} from './financeRepository';

export class ApiRepository implements FinanceRepository {
  readonly mode = 'authenticated' as const;

  async getWorkspaceData(): Promise<WorkspaceFinanceSnapshot> {
    return api.getState();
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
}
