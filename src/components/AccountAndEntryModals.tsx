import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Equal, Minus, Plus, Trash2, X } from 'lucide-react';
import {
  AccountCategory,
  FinanceAccount,
  LedgerEntry,
  VALIDATION_LIMITS,
  WorkspaceScope,
} from '../types/finance';
import { formatCurrency, getTodayDateString, roundAmount } from '../utils/formatters';

function useModalEscape(isOpen: boolean, disabled: boolean, onClose: () => void) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !disabled) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, disabled, onClose]);
}

interface AccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (data: {
    id?: string;
    name: string;
    category: AccountCategory;
    scope: WorkspaceScope;
    initialBalance: number;
    visibleToFamily: boolean;
  }) => Promise<void>;
  editingAccount?: FinanceAccount | null;
  defaultScope: WorkspaceScope;
  hasFamily: boolean;
  currencySymbol: string;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  isOpen,
  onClose,
  onSave,
  editingAccount,
  defaultScope,
  hasFamily,
  currencySymbol,
}) => {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<AccountCategory>('bank');
  const [scope, setScope] = useState<WorkspaceScope>(defaultScope);
  const [balanceInput, setBalanceInput] = useState('0');
  const [visibleToFamily, setVisibleToFamily] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedKeyRef = useRef<string | null>(null);

  useModalEscape(isOpen, submitting, onClose);

  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      return;
    }
    const initKey = editingAccount ? `edit:${editingAccount.id}` : `new:${defaultScope}`;
    if (initializedKeyRef.current === initKey) return;
    initializedKeyRef.current = initKey;

    setError(null);
    if (editingAccount) {
      setName(editingAccount.name);
      setCategory(editingAccount.category);
      setScope(editingAccount.scope);
      setBalanceInput(String(editingAccount.balance));
      setVisibleToFamily(Boolean(editingAccount.visibleToFamily) && hasFamily);
    } else {
      setName('');
      setCategory('bank');
      setScope(defaultScope === 'family' && !hasFamily ? 'personal' : defaultScope);
      setBalanceInput('0');
      setVisibleToFamily(false);
    }
  }, [isOpen, editingAccount, defaultScope, hasFamily]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH) {
      setError(`Account name is required (max ${VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH} chars).`);
      return;
    }
    if (scope === 'family' && !hasFamily) {
      setError('You must create or join a Family workspace before creating a Family account.');
      return;
    }
    const parsedBalance = roundAmount(parseFloat(balanceInput || '0'));
    if (
      !Number.isFinite(parsedBalance) ||
      Math.abs(parsedBalance) > VALIDATION_LIMITS.MAX_AMOUNT
    ) {
      setError('Please enter a valid balance.');
      return;
    }

    setSubmitting(true);
    try {
      await onSave({
        id: editingAccount?.id,
        name: trimmedName,
        category,
        scope,
        initialBalance: parsedBalance,
        visibleToFamily: scope === 'personal' && hasFamily ? visibleToFamily : false,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-5">
          <h3 id="account-modal-title" className="font-display text-lg font-semibold text-[#18181B]">
            {editingAccount ? 'Edit Account' : 'Create Account'}
          </h3>
          <button
            type="button"
            aria-label="Close modal"
            disabled={submitting}
            onClick={onClose}
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {!editingAccount && (
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                Workspace Scope
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setScope('personal')}
                  className={`py-2 px-3 text-xs font-medium border transition-colors cursor-pointer ${
                    scope === 'personal'
                      ? 'bg-[#0F5338] text-white border-[#0F5338]'
                      : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8]'
                  }`}
                >
                  Personal Space (Private)
                </button>
                <button
                  type="button"
                  disabled={!hasFamily}
                  onClick={() => setScope('family')}
                  className={`py-2 px-3 text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                    scope === 'family'
                      ? 'bg-[#0F5338] text-white border-[#0F5338]'
                      : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8]'
                  }`}
                >
                  {hasFamily ? 'Family' : 'Family (Join First)'}
                </button>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              Account Title
            </label>
            <input
              type="text"
              required
              maxLength={VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. BNP Paribas Current, Household Cash Safe"
              className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              Account Type
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'bank', label: 'Bank Account' },
                  { id: 'cash', label: 'Cash Savings' },
                  { id: 'savings', label: 'Savings Vault' },
                ] as { id: AccountCategory; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setCategory(item.id)}
                  className={`py-2 px-2 text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    category === item.id
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {scope === 'personal' && (
            <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#18181B]">
                  Visible to Family
                </div>
                <div className="text-xs text-[#57534E] mt-0.5">
                  {hasFamily
                    ? 'Family members can view this account, its balance, and its ledger entries (read-only), and it counts toward Family totals and charts.'
                    : 'Join or create a Family workspace first to share a personal account.'}
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={hasFamily && visibleToFamily}
                disabled={!hasFamily}
                onClick={() => setVisibleToFamily((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center transition-colors duration-150 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  hasFamily && visibleToFamily ? 'bg-[#0F5338]' : 'bg-[#D6D3CD]'
                }`}
              >
                <span className="sr-only">Toggle family visibility</span>
                <span
                  className={`inline-block h-4 w-4 bg-white transition-transform duration-150 ${
                    hasFamily && visibleToFamily ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          )}

          {!editingAccount && (
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                Opening Balance
              </label>
              <div className="flex items-center bg-[#FAF8F5] border border-[#E5E0D8] focus-within:border-[#0F5338]">
                <span className="font-mono text-sm text-[#57534E] pl-3 pr-1.5 select-none shrink-0">
                  {currencySymbol}
                </span>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={balanceInput}
                  onChange={(e) => setBalanceInput(e.target.value)}
                  className="w-full py-2 pr-3 bg-transparent text-sm font-mono tabular-nums text-[#18181B] focus:outline-none"
                />
              </div>
              <p className="text-xs text-[#57534E] mt-1">
                If non-zero, an opening deposit or withdrawal entry will be recorded automatically.
              </p>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? 'Saving...'
                : editingAccount
                ? 'Save Changes'
                : 'Create Account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export type EntryModalMode = 'deposit' | 'withdrawal' | 'set_balance';

interface EntryModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: FinanceAccount[];
  defaultAccountId?: string;
  defaultMode?: EntryModalMode;
  editingEntry?: LedgerEntry | null;
  currencySymbol: string;
  onSave: (data: {
    entryId?: string;
    accountId: string;
    type: 'deposit' | 'withdrawal';
    amount: number;
    date: string;
    note: string;
    targetBalance?: number;
  }) => Promise<void>;
}

export const EntryModal: React.FC<EntryModalProps> = ({
  isOpen,
  onClose,
  accounts,
  defaultAccountId,
  defaultMode = 'deposit',
  editingEntry,
  currencySymbol,
  onSave,
}) => {
  const [accountId, setAccountId] = useState('');
  const [mode, setMode] = useState<EntryModalMode>(defaultMode);
  const [amountInput, setAmountInput] = useState('');
  const [date, setDate] = useState(getTodayDateString());
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const initializedKeyRef = useRef<string | null>(null);
  const accountsRef = useRef<FinanceAccount[]>(accounts);
  accountsRef.current = accounts;

  useModalEscape(isOpen, submitting, onClose);

  // Initialize form state only on modal open or editingEntry change — never on background snapshot refreshes
  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      return;
    }
    const initKey = editingEntry
      ? `edit:${editingEntry.id}`
      : `new:${defaultAccountId || ''}:${defaultMode}`;
    if (initializedKeyRef.current === initKey) return;
    initializedKeyRef.current = initKey;

    setError(null);
    if (editingEntry) {
      setAccountId(editingEntry.accountId);
      setMode(
        editingEntry.type === 'withdrawal' || editingEntry.type === 'transfer_out'
          ? 'withdrawal'
          : 'deposit'
      );
      setAmountInput(String(editingEntry.amount));
      setDate(editingEntry.date);
      setNote(editingEntry.note);
    } else {
      const currentAccounts = accountsRef.current;
      const fallbackAcc =
        currentAccounts.find((a) => a.id === defaultAccountId)?.id ||
        currentAccounts[0]?.id ||
        '';
      setAccountId(fallbackAcc);
      setMode(defaultMode);
      setAmountInput('');
      setDate(getTodayDateString());
      setNote('');
    }
  }, [isOpen, editingEntry, defaultAccountId, defaultMode]);

  // If the selected account was removed in the background, select a valid fallback without clearing inputs
  useEffect(() => {
    if (!isOpen || editingEntry) return;
    if (accountId && !accounts.some((a) => a.id === accountId)) {
      setAccountId(accounts[0]?.id || '');
    }
  }, [isOpen, editingEntry, accountId, accounts]);

  if (!isOpen) return null;

  const selectedAccount = accounts.find((a) => a.id === accountId);
  const isSetBalanceMode = !editingEntry && mode === 'set_balance';

  const trimmedAmountStr = amountInput.trim();
  const parsedRawNumber = trimmedAmountStr !== '' ? Number(trimmedAmountStr) : NaN;
  const hasValidTarget = isSetBalanceMode && Number.isFinite(parsedRawNumber);
  const parsedTargetBalance = hasValidTarget ? roundAmount(parsedRawNumber) : null;
  const calculatedDelta =
    isSetBalanceMode && selectedAccount && parsedTargetBalance !== null
      ? roundAmount(parsedTargetBalance - selectedAccount.balance)
      : null;
  const isZeroChange = isSetBalanceMode && calculatedDelta === 0;

  const handleModeChange = (nextMode: EntryModalMode) => {
    setMode(nextMode);
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!accountId || !selectedAccount) {
      setError('Please select a target account.');
      return;
    }
    if (!VALIDATION_LIMITS.DATE_PATTERN.test(date)) {
      setError('Please select a valid date (YYYY-MM-DD).');
      return;
    }
    const trimmedNote = note.trim();
    if (trimmedNote.length > VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH) {
      setError(`Note cannot exceed ${VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH} characters.`);
      return;
    }

    let resolvedType: 'deposit' | 'withdrawal';
    let resolvedAmount: number;
    let finalNote = trimmedNote;
    let targetBalance: number | undefined;

    if (isSetBalanceMode) {
      if (
        parsedTargetBalance === null ||
        Math.abs(parsedTargetBalance) > VALIDATION_LIMITS.MAX_AMOUNT
      ) {
        setError('Please enter a valid new total balance.');
        return;
      }
      if (calculatedDelta === null || calculatedDelta === 0) {
        setError('No change — enter a different total balance to record an update.');
        return;
      }
      const absDelta = roundAmount(Math.abs(calculatedDelta));
      if (absDelta > VALIDATION_LIMITS.MAX_AMOUNT) {
        setError('Calculated balance adjustment exceeds the maximum single-entry limit.');
        return;
      }
      resolvedType = calculatedDelta > 0 ? 'deposit' : 'withdrawal';
      resolvedAmount = absDelta;
      finalNote = trimmedNote || 'Balance update';
      targetBalance = parsedTargetBalance;
    } else {
      const parsedAmount = roundAmount(parseFloat(amountInput));
      if (
        !Number.isFinite(parsedAmount) ||
        parsedAmount <= 0 ||
        parsedAmount > VALIDATION_LIMITS.MAX_AMOUNT
      ) {
        setError(
          `Please enter a positive amount greater than ${formatCurrency(0, currencySymbol)}.`
        );
        return;
      }
      resolvedType = mode === 'withdrawal' ? 'withdrawal' : 'deposit';
      resolvedAmount = parsedAmount;
    }

    setSubmitting(true);
    try {
      await onSave({
        entryId: editingEntry?.id,
        accountId,
        type: resolvedType,
        amount: resolvedAmount,
        date,
        note: finalNote,
        targetBalance,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to save entry.');
    } finally {
      setSubmitting(false);
    }
  };

  const submitButtonClass = isSetBalanceMode
    ? calculatedDelta !== null && calculatedDelta > 0
      ? 'bg-[#0F5338] hover:bg-[#0A3D28]'
      : calculatedDelta !== null && calculatedDelta < 0
      ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
      : 'bg-[#18181B] hover:bg-[#27272A]'
    : mode === 'withdrawal'
    ? 'bg-[#B91C1C] hover:bg-[#991B1B]'
    : 'bg-[#0F5338] hover:bg-[#0A3D28]';

  const submitButtonLabel = submitting
    ? 'Recording...'
    : editingEntry
    ? 'Update Entry'
    : isSetBalanceMode
    ? isZeroChange
      ? 'No Change'
      : calculatedDelta !== null && calculatedDelta > 0
      ? `Record Gain (${formatCurrency(calculatedDelta, currencySymbol, true)})`
      : calculatedDelta !== null && calculatedDelta < 0
      ? `Record Loss (${formatCurrency(calculatedDelta, currencySymbol, true)})`
      : 'Set New Balance'
    : mode === 'withdrawal'
    ? 'Record Withdrawal (-)'
    : 'Record Deposit (+)';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="entry-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-5">
          <h3 id="entry-modal-title" className="font-display text-lg font-semibold text-[#18181B]">
            {editingEntry
              ? 'Edit Ledger Entry'
              : isSetBalanceMode
              ? 'Set New Account Balance'
              : 'Log Ledger Entry'}
          </h3>
          <button
            type="button"
            aria-label="Close modal"
            disabled={submitting}
            onClick={onClose}
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Entry Mode: Deposit (+), Withdrawal (-), or Set Balance (=) */}
          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              {editingEntry ? 'Entry Direction' : 'Entry Mode'}
            </label>
            <div className={`grid gap-2 ${editingEntry ? 'grid-cols-2' : 'grid-cols-3'}`}>
              <button
                type="button"
                disabled={Boolean(editingEntry?.isTransfer)}
                onClick={() => handleModeChange('deposit')}
                className={`py-2.5 px-2.5 text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  mode === 'deposit'
                    ? 'bg-[#15803D] text-white border-[#15803D]'
                    : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8] hover:bg-[#F3F0EA]'
                }`}
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{editingEntry ? 'Add / Deposit (+)' : 'Add (+)'}</span>
              </button>
              <button
                type="button"
                disabled={Boolean(editingEntry?.isTransfer)}
                onClick={() => handleModeChange('withdrawal')}
                className={`py-2.5 px-2.5 text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap ${
                  mode === 'withdrawal'
                    ? 'bg-[#B91C1C] text-white border-[#B91C1C]'
                    : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8] hover:bg-[#F3F0EA]'
                }`}
              >
                <Minus className="w-3.5 h-3.5 shrink-0" />
                <span>{editingEntry ? 'Subtract / Withdraw (-)' : 'Subtract (-)'}</span>
              </button>
              {!editingEntry && (
                <button
                  type="button"
                  onClick={() => handleModeChange('set_balance')}
                  className={`py-2.5 px-2.5 text-xs font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'set_balance'
                      ? 'bg-[#18181B] text-white border-[#18181B]'
                      : 'bg-[#FAF8F5] text-[#18181B] border-[#E5E0D8] hover:bg-[#F3F0EA]'
                  }`}
                >
                  <Equal className="w-3.5 h-3.5 shrink-0" />
                  <span>Set Balance</span>
                </button>
              )}
            </div>
            {editingEntry?.isTransfer && (
              <p className="text-xs text-[#57534E] mt-1">
                Transfer entry: editing amount, date, or note will automatically synchronize both
                linked transfer accounts.
              </p>
            )}
          </div>

          {/* Account Picker */}
          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              Account
            </label>
            <select
              value={accountId}
              disabled={Boolean(editingEntry)}
              onChange={(e) => {
                setAccountId(e.target.value);
                setError(null);
              }}
              className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338] disabled:opacity-60"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  [{acc.scope === 'personal' ? 'Personal' : 'Family'}] {acc.name} (
                  {formatCurrency(acc.balance, currencySymbol)})
                </option>
              ))}
            </select>
            {selectedAccount && !editingEntry && !isSetBalanceMode && (
              <div className="text-xs text-[#57534E] mt-1 font-mono tabular-nums">
                Current balance: {formatCurrency(selectedAccount.balance, currencySymbol)}
              </div>
            )}
          </div>

          {/* Amount / New Balance & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                {isSetBalanceMode ? 'New Total Balance' : 'Amount'}
              </label>
              <div className="flex items-center bg-[#FAF8F5] border border-[#E5E0D8] focus-within:border-[#0F5338]">
                <span className="font-mono text-sm text-[#57534E] pl-3 pr-1.5 select-none shrink-0">
                  {currencySymbol}
                </span>
                <input
                  type="number"
                  step="0.01"
                  min={isSetBalanceMode ? undefined : '0.01'}
                  required
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value);
                    setError(null);
                  }}
                  placeholder={
                    isSetBalanceMode && selectedAccount
                      ? selectedAccount.balance.toFixed(2)
                      : '0.00'
                  }
                  className="w-full py-2 pr-3 bg-transparent text-sm font-mono tabular-nums text-[#18181B] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                Date
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm font-mono tabular-nums text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
          </div>

          {/* Live Reconciliation Preview (Set New Balance Mode) */}
          {isSetBalanceMode && selectedAccount && (
            <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between font-mono tabular-nums">
                <span className="text-[#57534E]">Previous → New Balance</span>
                <span className="text-[#18181B] font-semibold">
                  {formatCurrency(selectedAccount.balance, currencySymbol)}
                  {' → '}
                  {parsedTargetBalance !== null
                    ? formatCurrency(parsedTargetBalance, currencySymbol)
                    : '—'}
                </span>
              </div>
              <div className="pt-2 border-t border-[#E5E0D8] flex items-center justify-between gap-2">
                <span className="text-[#57534E]">Calculated Change</span>
                {calculatedDelta === null ? (
                  <span className="text-[#57534E]">Type current total above</span>
                ) : calculatedDelta > 0 ? (
                  <span className="font-mono tabular-nums font-semibold text-[#15803D]">
                    {formatCurrency(calculatedDelta, currencySymbol, true)} · Gain (Deposit)
                  </span>
                ) : calculatedDelta < 0 ? (
                  <span className="font-mono tabular-nums font-semibold text-[#B91C1C]">
                    {formatCurrency(calculatedDelta, currencySymbol, true)} · Loss (Withdrawal)
                  </span>
                ) : (
                  <span className="font-mono tabular-nums font-medium text-[#57534E]">
                    {formatCurrency(0, currencySymbol)} · No change
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Optional Note */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-medium text-[#18181B]">
                Note (Optional)
              </label>
              <span className="text-xs text-[#57534E] font-mono">
                {note.length}/{VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH}
              </span>
            </div>
            <input
              type="text"
              maxLength={VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isSetBalanceMode
                  ? 'Defaults to "Balance update" if left blank'
                  : 'e.g. Monthly salary, Weekly groceries, Cash withdrawal'
              }
              className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                (isSetBalanceMode && (!hasValidTarget || calculatedDelta === null || isZeroChange))
              }
              className={`px-4 py-2 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap ${submitButtonClass}`}
            >
              {submitButtonLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface TransferModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: FinanceAccount[];
  defaultFromAccountId?: string;
  currencySymbol: string;
  onTransfer: (data: {
    fromAccountId: string;
    toAccountId: string;
    amount: number;
    date: string;
    note: string;
  }) => Promise<void>;
}

export const TransferModal: React.FC<TransferModalProps> = ({
  isOpen,
  onClose,
  accounts,
  defaultFromAccountId,
  currencySymbol,
  onTransfer,
}) => {
  const [fromAccountId, setFromAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [date, setDate] = useState(getTodayDateString());
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasOpenRef = useRef(false);
  const accountsRef = useRef<FinanceAccount[]>(accounts);
  accountsRef.current = accounts;

  useModalEscape(isOpen, submitting, onClose);

  // Initialize only when opening so background state refreshes don't wipe user input
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setError(null);
    const currentAccounts = accountsRef.current;
    const first =
      currentAccounts.find((a) => a.id === defaultFromAccountId)?.id ||
      currentAccounts[0]?.id ||
      '';
    const second = currentAccounts.find((a) => a.id !== first)?.id || '';
    setFromAccountId(first);
    setToAccountId(second);
    setAmountInput('');
    setDate(getTodayDateString());
    setNote('');
  }, [isOpen, defaultFromAccountId]);

  if (!isOpen) return null;

  const fromAcc = accounts.find((a) => a.id === fromAccountId);
  const toAcc = accounts.find((a) => a.id === toAccountId);
  const parsedAmount = roundAmount(parseFloat(amountInput || '0'));
  const isCrossWorkspace = fromAcc && toAcc && fromAcc.scope !== toAcc.scope;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!fromAccountId || !toAccountId) {
      setError('Both source and destination accounts are required.');
      return;
    }
    if (fromAccountId === toAccountId) {
      setError('Source and destination accounts must be different.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > VALIDATION_LIMITS.MAX_AMOUNT) {
      setError('Please enter a positive transfer amount.');
      return;
    }
    if (!VALIDATION_LIMITS.DATE_PATTERN.test(date)) {
      setError('Please enter a valid date.');
      return;
    }
    const trimmedNote = note.trim();
    if (trimmedNote.length > VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH) {
      setError(`Note cannot exceed ${VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH} characters.`);
      return;
    }

    setSubmitting(true);
    try {
      await onTransfer({
        fromAccountId,
        toAccountId,
        amount: parsedAmount,
        date,
        note: trimmedNote,
      });
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Transfer failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="transfer-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-md w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-5">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-[#0F5338]" />
            <h3 id="transfer-modal-title" className="font-display text-lg font-semibold text-[#18181B]">
              Transfer Between Accounts
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            disabled={submitting}
            onClick={onClose}
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              From Account (Source)
            </label>
            <select
              value={fromAccountId}
              onChange={(e) => setFromAccountId(e.target.value)}
              className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  [{acc.scope === 'personal' ? 'Personal' : 'Family'}] {acc.name} (
                  {formatCurrency(acc.balance, currencySymbol)})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              To Account (Destination)
            </label>
            <select
              value={toAccountId}
              onChange={(e) => setToAccountId(e.target.value)}
              className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  [{acc.scope === 'personal' ? 'Personal' : 'Family'}] {acc.name} (
                  {formatCurrency(acc.balance, currencySymbol)})
                </option>
              ))}
            </select>
          </div>

          {isCrossWorkspace && (
            <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3 text-xs text-[#57534E]">
              Cross-Workspace Transfer: Moving funds from{' '}
              <span className="font-semibold text-[#18181B] capitalize">{fromAcc?.scope}</span> to{' '}
              <span className="font-semibold text-[#18181B] capitalize">{toAcc?.scope}</span>.
              Automatically excluded from Monthly Growth &amp; Losses charts.
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                Transfer Amount
              </label>
              <div className="flex items-center bg-[#FAF8F5] border border-[#E5E0D8] focus-within:border-[#0F5338]">
                <span className="font-mono text-sm text-[#57534E] pl-3 pr-1.5 select-none shrink-0">
                  {currencySymbol}
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="0.00"
                  className="w-full py-2 pr-3 bg-transparent text-sm font-mono tabular-nums text-[#18181B] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                Date
              </label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm font-mono tabular-nums text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
          </div>

          {fromAcc && toAcc && parsedAmount > 0 && fromAcc.id !== toAcc.id && (
            <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3 text-xs space-y-1.5 font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="text-[#57534E] truncate max-w-[180px]">{fromAcc.name}:</span>
                <span>
                  {formatCurrency(fromAcc.balance, currencySymbol)} →{' '}
                  <strong className="text-[#B91C1C]">
                    {formatCurrency(roundAmount(fromAcc.balance - parsedAmount), currencySymbol)}
                  </strong>
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#57534E] truncate max-w-[180px]">{toAcc.name}:</span>
                <span>
                  {formatCurrency(toAcc.balance, currencySymbol)} →{' '}
                  <strong className="text-[#15803D]">
                    {formatCurrency(roundAmount(toAcc.balance + parsedAmount), currencySymbol)}
                  </strong>
                </span>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#18181B] mb-1.5">
              Note (Optional)
            </label>
            <input
              type="text"
              maxLength={VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Monthly contribution to family household account"
              className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E0D8]">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || accounts.length < 2}
              className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Transferring...' : 'Execute Transfer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  title,
  description,
  confirmLabel = 'Delete Permanently',
  onClose,
  onConfirm,
}) => {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useModalEscape(isOpen, deleting, onClose);

  useEffect(() => {
    if (isOpen) {
      setError(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleConfirm = async () => {
    setError(null);
    setDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Deletion failed.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-md w-full p-6">
        <div className="flex items-center gap-2 text-[#B91C1C] mb-3">
          <Trash2 className="w-5 h-5" />
          <h3 id="confirm-delete-modal-title" className="font-display text-lg font-semibold text-[#18181B]">
            {title}
          </h3>
        </div>
        <p className="text-sm text-[#57534E] leading-relaxed mb-4">{description}</p>
        {error && (
          <div className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4">
            {error}
          </div>
        )}
        <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#E5E0D8]">
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={handleConfirm}
            className="px-4 py-2 bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
          >
            {deleting ? 'Deleting...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
