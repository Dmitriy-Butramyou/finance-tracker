import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  HardDrive,
  Lock,
  LogIn,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { GuestDataSummary } from '../types/finance';
import { formatCurrency } from '../utils/formatters';
import { CurrencySettingsCard } from './CurrencySettings';

export interface GuestModeBannerProps {
  guestSummary: GuestDataSummary;
  onOpenAuth: (mode: 'signin' | 'signup') => void;
}

export const GuestModeBanner: React.FC<GuestModeBannerProps> = ({
  guestSummary,
  onOpenAuth,
}) => {
  const hasRecords = guestSummary.accountCount > 0 || guestSummary.entryCount > 0;

  return (
    <div className="w-full bg-[#F3F0EA] border-b border-[#E5E0D8]">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <HardDrive className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
          <div className="text-xs text-[#18181B] leading-relaxed space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                <strong className="font-semibold">Guest Mode</strong> — Your data is saved
                locally in this browser. Sign in or create an account to back up and sync your
                ledger.
              </span>
              {hasRecords && (
                <span className="font-mono tabular-nums text-[11px] bg-white border border-[#E5E0D8] px-2 py-0.5 text-[#18181B] whitespace-nowrap">
                  {guestSummary.accountCount} account{guestSummary.accountCount === 1 ? '' : 's'} ·{' '}
                  {guestSummary.entryCount} entr{guestSummary.entryCount === 1 ? 'y' : 'ies'} local
                </span>
              )}
            </div>

            {guestSummary.isStorageDegraded && (
              <div
                role="status"
                className="flex items-center gap-1.5 text-[#B45309] font-medium"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Browser local storage is blocked — records exist only for this tab session and
                  will not survive reload.
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenAuth('signin')}
            className="px-3 py-1.5 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="px-3 py-1.5 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
          >
            Create Account
          </button>
        </div>
      </div>
    </div>
  );
};

export interface SyncStatusBannerProps {
  status: 'idle' | 'syncing' | 'error';
  errorMessage: string | null;
  guestSummary: GuestDataSummary;
  onRetrySync: () => Promise<void>;
  onDiscardLocalData: () => void;
}

export const SyncStatusBanner: React.FC<SyncStatusBannerProps> = ({
  status,
  errorMessage,
  guestSummary,
  onRetrySync,
  onDiscardLocalData,
}) => {
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (status !== 'error') {
      setConfirmDiscard(false);
    }
  }, [status]);

  if (status === 'idle') return null;

  if (status === 'syncing') {
    return (
      <div
        role="status"
        className="w-full bg-[#F3F0EA] border-b border-[#E5E0D8] text-[#18181B]"
      >
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="w-3.5 h-3.5 text-[#0F5338] animate-spin shrink-0" />
            <span>
              Syncing your local guest data to your account...
              {(guestSummary.accountCount > 0 || guestSummary.entryCount > 0) && (
                <span className="font-mono tabular-nums text-[#57534E] ml-2">
                  ({guestSummary.accountCount} account
                  {guestSummary.accountCount === 1 ? '' : 's'} · {guestSummary.entryCount} entr
                  {guestSummary.entryCount === 1 ? 'y' : 'ies'})
                </span>
              )}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="w-full bg-[#FEE2E2] border-b border-[#B91C1C]/30 text-[#18181B]"
    >
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-[#B91C1C] shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-semibold text-[#B91C1C]">
              Could not sync local guest data:{' '}
              <span className="font-normal">
                {errorMessage || 'An unexpected error occurred during migration.'}
              </span>
            </div>
            <div className="text-[#57534E]">
              Your{' '}
              <span className="font-mono font-medium text-[#18181B] tabular-nums">
                {guestSummary.accountCount} account{guestSummary.accountCount === 1 ? '' : 's'}
              </span>{' '}
              and{' '}
              <span className="font-mono font-medium text-[#18181B] tabular-nums">
                {guestSummary.entryCount} ledger entr{guestSummary.entryCount === 1 ? 'y' : 'ies'}
              </span>{' '}
              remain safely preserved in this browser.
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void onRetrySync();
            }}
            className="px-3 py-1.5 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry Sync</span>
          </button>

          {!confirmDiscard ? (
            <button
              type="button"
              onClick={() => setConfirmDiscard(true)}
              className="px-3 py-1.5 bg-white border border-[#B91C1C]/30 hover:bg-[#FAF8F5] text-[#B91C1C] text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              Discard Local Data
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 bg-white border border-[#B91C1C]/40 px-3 py-1.5 text-xs">
              <span className="text-[#B91C1C] font-medium">
                Permanently delete local browser copy?
              </span>
              <button
                type="button"
                onClick={onDiscardLocalData}
                className="px-2.5 py-1 bg-[#B91C1C] hover:bg-[#991B1B] text-white font-medium cursor-pointer whitespace-nowrap"
              >
                Yes, Discard
              </button>
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="px-2 py-1 text-[#57534E] hover:text-[#18181B] cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export interface GuestFamilyPromptSectionProps {
  pendingInviteCode: string | null;
  guestSummary: GuestDataSummary;
  onOpenAuth: (mode: 'signin' | 'signup') => void;
}

export const GuestFamilyPromptSection: React.FC<GuestFamilyPromptSectionProps> = ({
  pendingInviteCode,
  guestSummary,
  onOpenAuth,
}) => {
  const hasGuestRecords = guestSummary.accountCount > 0 || guestSummary.entryCount > 0;

  return (
    <div className="space-y-6">
      <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
        <div className="flex items-center gap-2 text-xs text-[#57534E] mb-1">
          <Users className="w-3.5 h-3.5 text-[#0F5338]" />
          <span>Collaborative Household Banking · Approved Account Required</span>
        </div>
        <h2 className="font-display text-2xl font-semibold text-[#18181B] mb-2">Family Space</h2>
        <p className="text-sm text-[#57534E] max-w-2xl leading-relaxed">
          Shared Family Spaces connect household members to collaborative family accounts backed by
          PostgreSQL. Sign in or create an account to create a Family workspace, join via invite
          code, or selectively share view-only personal accounts.
        </p>

        {pendingInviteCode && (
          <div className="mt-5 bg-[#F3F0EA] border border-[#0F5338] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs text-[#18181B] leading-relaxed">
              <div className="text-[#57534E] mb-0.5">Family Invitation Detected</div>
              Sign in or create an account to join Family Workspace{' '}
              <span className="font-mono font-semibold text-[#0F5338]">{pendingInviteCode}</span>{' '}
              as soon as your account is approved.
            </div>
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="px-3.5 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Continue with Invite
            </button>
          </div>
        )}

        {hasGuestRecords && (
          <div className="mt-5 bg-[#FAF8F5] border border-[#E5E0D8] p-4 flex items-start gap-2.5 text-xs text-[#57534E] leading-relaxed">
            <HardDrive className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
            <span>
              Your{' '}
              <span className="font-mono font-medium text-[#18181B] tabular-nums">
                {guestSummary.accountCount} local account
                {guestSummary.accountCount === 1 ? '' : 's'}
              </span>{' '}
              and{' '}
              <span className="font-mono font-medium text-[#18181B] tabular-nums">
                {guestSummary.entryCount} entr{guestSummary.entryCount === 1 ? 'y' : 'ies'}
              </span>{' '}
              will migrate privately into your Personal Space once approved—never shared with a
              Family unless you explicitly opt in.
            </span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 mt-6 pt-6 border-t border-[#E5E0D8]">
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Create Account</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('signin')}
            className="px-4 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-8 pt-6 border-t border-[#E5E0D8]">
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs font-semibold text-[#18181B] mb-1">
              01. Equal Collaborators
            </div>
            <p className="text-xs text-[#57534E] leading-relaxed">
              Invite household members with an 8-character code so everyone can log shared family
              expenses and transfers.
            </p>
          </div>
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs font-semibold text-[#18181B] mb-1">
              02. Strict Personal Privacy
            </div>
            <p className="text-xs text-[#57534E] leading-relaxed">
              Your personal accounts remain strictly private by default, or view-only if you
              choose to share them.
            </p>
          </div>
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs font-semibold text-[#18181B] mb-1">
              03. Combined Analytics
            </div>
            <p className="text-xs text-[#57534E] leading-relaxed">
              Switch effortlessly between Personal, Family, and Combined wealth views with
              transfer-aware growth charts.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};

export interface GuestUserPanelSectionProps {
  guestSummary: GuestDataSummary;
  currencySymbol: string;
  onUpdateCurrencySymbol: (symbol: string) => Promise<void>;
  onOpenAuth: (mode: 'signin' | 'signup') => void;
  onRequestClearGuestData: () => void;
}

export const GuestUserPanelSection: React.FC<GuestUserPanelSectionProps> = ({
  guestSummary,
  currencySymbol,
  onUpdateCurrencySymbol,
  onOpenAuth,
  onRequestClearGuestData,
}) => {
  const hasLocalData = guestSummary.accountCount > 0 || guestSummary.entryCount > 0;

  return (
    <div className="space-y-6">
      {/* 1. LOCAL GUEST STORAGE SUMMARY */}
      <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
        <div className="pb-6 border-b border-[#E5E0D8]">
          <div className="text-xs text-[#57534E] mb-1">
            Guest Mode · Local Browser Storage
          </div>
          <h2 className="font-display text-2xl font-semibold text-[#18181B]">
            User Panel (Guest Mode)
          </h2>
          <p className="text-sm text-[#57534E] mt-1 max-w-2xl leading-relaxed">
            You are currently managing your personal ledger locally without signing in. Create
            an account or sign in at any time to sync your local accounts and transaction history
            to PostgreSQL.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6">
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Local Accounts</div>
            <div className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
              {guestSummary.accountCount}
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Local Ledger Entries</div>
            <div className="font-mono text-xl font-semibold tabular-nums text-[#18181B]">
              {guestSummary.entryCount}
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Local Total Balance</div>
            <div
              className={`font-mono text-xl font-semibold tabular-nums ${
                guestSummary.totalBalance < 0 ? 'text-[#B91C1C]' : 'text-[#18181B]'
              }`}
            >
              {formatCurrency(guestSummary.totalBalance, currencySymbol)}
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Storage Health</div>
            <div
              className={`text-sm font-semibold ${
                guestSummary.isStorageDegraded ? 'text-[#B45309]' : 'text-[#15803D]'
              }`}
            >
              {guestSummary.isStorageDegraded
                ? 'In-Memory Only (Restricted)'
                : 'Active (Local Storage)'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 mt-6 pt-6 border-t border-[#E5E0D8]">
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Create Account to Sync</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAuth('signin')}
            className="px-4 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign In to Sync</span>
          </button>
        </div>
      </section>

      {/* 2. DISPLAY CURRENCY SETTINGS */}
      <CurrencySettingsCard
        currencySymbol={currencySymbol}
        onUpdateCurrencySymbol={onUpdateCurrencySymbol}
        isGuest
      />

      {/* 3. BROWSER STORAGE & SAFARI ITP NOTICE */}
      <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E5E0D8] mb-4">
          <ShieldCheck className="w-4 h-4 text-[#0F5338]" />
          <h3 className="font-display text-lg font-semibold text-[#18181B]">
            Local Storage Retention &amp; Browser Notice
          </h3>
        </div>

        <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4 text-xs text-[#18181B] leading-relaxed space-y-2">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
            <div>
              <strong className="font-semibold">
                Safari 7-Day Local Storage Eviction (ITP):
              </strong>{' '}
              <span className="text-[#57534E]">
                Safari&rsquo;s Intelligent Tracking Prevention automatically deletes browser{' '}
                <code className="font-mono text-[#18181B]">localStorage</code> data after{' '}
                <strong className="text-[#18181B]">7 days without interacting</strong> with this
                site. Clearing site data, switching devices, or using Private Browsing will also
                erase local guest records.
              </span>
            </div>
          </div>
          <div className="flex items-start gap-2.5 pt-2 border-t border-[#E5E0D8]">
            <Lock className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
            <span className="text-[#57534E]">
              To back up your wealth history durably in PostgreSQL and access it across browsers,
              sign in or create an account above. Your local data migrates automatically upon
              approval.
            </span>
          </div>
        </div>
      </section>

      {/* 3. DANGER ZONE: CLEAR LOCAL GUEST DATA */}
      <section className="bg-white border border-[#B91C1C]/30 p-6 lg:p-8">
        <div className="pb-4 border-b border-[#E5E0D8] mb-5">
          <div className="text-xs font-mono text-[#B91C1C] mb-1">
            Danger Zone · Local Browser Data
          </div>
          <div className="flex items-center gap-2 text-[#B91C1C]">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h3 className="font-display text-xl font-semibold text-[#B91C1C]">
              Clear Local Guest Data
            </h3>
          </div>
        </div>

        <p className="text-sm text-[#57534E] leading-relaxed mb-5 max-w-3xl">
          Permanently remove all locally stored guest accounts and ledger entries from this
          browser. This action cannot be undone unless your data has already been synced to an
          account.
        </p>

        <button
          type="button"
          disabled={!hasLocalData}
          onClick={onRequestClearGuestData}
          className="px-4 py-2 bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Local Guest Data</span>
        </button>
      </section>
    </div>
  );
};
