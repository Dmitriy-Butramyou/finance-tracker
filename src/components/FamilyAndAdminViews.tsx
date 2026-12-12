import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  LogOut,
  Plus,
  Shield,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  ApprovalStatus,
  FamilyWorkspace,
  FinanceAccount,
  UserProfile,
  UserRole,
  VALIDATION_LIMITS,
} from '../types/finance';
import { formatCurrency, formatDateDisplay } from '../utils/formatters';

interface FamilyWorkspaceSectionProps {
  profile: UserProfile;
  family: FamilyWorkspace | null;
  familyAccounts: FinanceAccount[];
  currencySymbol: string;
  pendingInviteCode: string | null;
  onCreateFamily: (familyName: string) => Promise<void>;
  onJoinFamily: (inviteCode: string) => Promise<void>;
  onLeaveFamily: () => Promise<void>;
  onOpenNewFamilyAccount: () => void;
}

export const FamilyWorkspaceSection: React.FC<FamilyWorkspaceSectionProps> = ({
  profile,
  family,
  familyAccounts,
  currencySymbol,
  pendingInviteCode,
  onCreateFamily,
  onJoinFamily,
  onLeaveFamily,
  onOpenNewFamilyAccount,
}) => {
  const [familyNameInput, setFamilyNameInput] = useState('');
  const [inviteCodeInput, setInviteCodeInput] = useState(pendingInviteCode || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<'code' | 'link' | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);

  useEffect(() => {
    if (pendingInviteCode && !inviteCodeInput) {
      setInviteCodeInput(pendingInviteCode);
    }
  }, [pendingInviteCode, inviteCodeInput]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = familyNameInput.trim();
    if (!trimmed || trimmed.length > VALIDATION_LIMITS.FAMILY_NAME_MAX_LENGTH) {
      setError('Please enter a family name (1–80 characters).');
      return;
    }
    setBusy(true);
    try {
      await onCreateFamily(trimmed);
      setFamilyNameInput('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not create Family workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const normalized = inviteCodeInput.trim().toUpperCase();
    if (!normalized || !VALIDATION_LIMITS.ID_PATTERN.test(normalized)) {
      setError('Please enter a valid alphanumeric Family invite code.');
      return;
    }
    setBusy(true);
    try {
      await onJoinFamily(normalized);
      setInviteCodeInput('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not join Family workspace.');
    } finally {
      setBusy(false);
    }
  };

  const copyToClipboard = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 2000);
    } catch {
      // Fallback ignored
    }
  };

  if (!family) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
          <div className="text-xs text-[#57534E] mb-1">
            Collaborative Household Banking · Equal Member Access
          </div>
          <h2 className="font-display text-2xl font-semibold text-[#18181B] mb-2">
            Family Workspace Setup
          </h2>
          <p className="text-sm text-[#57534E] max-w-2xl">
            Create a shared Family space or join an existing household using an invite code or
            link. Every member inside a Family is an equal collaborator on shared family accounts,
            while your Personal accounts remain completely private.
          </p>

          {error && (
            <div className="mt-5 bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3.5 text-xs">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 mt-8 pt-6 border-t border-[#E5E0D8]">
            {/* Option 1: Create a New Family */}
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                <Plus className="w-4 h-4 text-[#0F5338]" />
                <span>01. Create a New Family Workspace</span>
              </div>
              <p className="text-xs text-[#57534E]">
                Generates a unique 8-character invite code and shareable link so your partner or
                family members can join immediately.
              </p>
              <div>
                <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                  Family or Household Title
                </label>
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.FAMILY_NAME_MAX_LENGTH}
                  value={familyNameInput}
                  onChange={(e) => setFamilyNameInput(e.target.value)}
                  placeholder="e.g. Family Household"
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Creating...' : 'Create Family Workspace'}
              </button>
            </form>

            {/* Option 2: Join with Invite Code */}
            <form
              onSubmit={handleJoin}
              className="space-y-4 lg:border-l lg:border-[#E5E0D8] lg:pl-8"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
                <KeyRound className="w-4 h-4 text-[#0F5338]" />
                <span>02. Join Existing Family with Invite Code</span>
              </div>
              <p className="text-xs text-[#57534E]">
                Enter the 8-character invite code shared by a family member to gain collaborator
                access to their shared family accounts.
              </p>
              <div>
                <label className="block text-xs font-medium text-[#18181B] mb-1.5">
                  Family Invite Code
                </label>
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.FAMILY_ID_MAX_LENGTH}
                  value={inviteCodeInput}
                  onChange={(e) => setInviteCodeInput(e.target.value.toUpperCase())}
                  placeholder="e.g. FAM7K9M2"
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm font-mono uppercase text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 bg-[#18181B] hover:bg-[#27272A] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Joining...' : 'Join Family Workspace'}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const inviteUrl = `${window.location.origin}${window.location.pathname}?invite=${family.inviteCode}`;
  const totalFamilyBalance = familyAccounts.reduce((sum, acc) => sum + acc.balance, 0);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-[#E5E0D8]">
          <div>
            <div className="text-xs text-[#57534E] mb-1">
              Active Shared Workspace · {family.memberIds.length} Collaborator
              {family.memberIds.length === 1 ? '' : 's'} · Created{' '}
              {formatDateDisplay(family.createdAt.slice(0, 10))}
            </div>
            <h2 className="font-display text-2xl font-semibold text-[#18181B]">{family.name}</h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onOpenNewFamilyAccount}
              className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Family Account</span>
            </button>

            {!confirmLeave ? (
              <button
                type="button"
                onClick={() => setConfirmLeave(true)}
                className="px-3 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#B91C1C] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Leave Family</span>
              </button>
            ) : (
              <div className="flex items-center gap-2 bg-[#FEE2E2] border border-[#B91C1C]/30 px-3 py-1.5">
                <span className="text-xs text-[#B91C1C]">Confirm leave?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onLeaveFamily();
                    } finally {
                      setBusy(false);
                      setConfirmLeave(false);
                    }
                  }}
                  className="text-xs font-semibold text-[#B91C1C] underline cursor-pointer"
                >
                  Yes, Leave
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmLeave(false)}
                  className="text-xs text-[#57534E] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Invite Code & Shareable Link Row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 py-6 border-b border-[#E5E0D8]">
          <div className="lg:col-span-5 bg-[#FAF8F5] border border-[#E5E0D8] p-4 flex flex-col justify-between">
            <div className="text-xs text-[#57534E] mb-1">Family Invite Code</div>
            <div className="flex items-center justify-between gap-4 my-1">
              <span className="font-mono text-2xl font-semibold tracking-wider text-[#0F5338]">
                {family.inviteCode}
              </span>
              <button
                type="button"
                onClick={() => copyToClipboard(family.inviteCode, 'code')}
                className="px-3 py-1.5 bg-white border border-[#E5E0D8] hover:bg-[#F3F0EA] text-xs font-medium text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiedType === 'code' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#15803D]" />
                    <span>Copied Code</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Code</span>
                  </>
                )}
              </button>
            </div>
            <div className="text-xs text-[#57534E] mt-1">
              Share this code with approved family members to grant equal collaborator access.
            </div>
          </div>

          <div className="lg:col-span-7 bg-[#FAF8F5] border border-[#E5E0D8] p-4 flex flex-col justify-between">
            <div className="text-xs text-[#57534E] mb-1">Shareable Family Invite Link</div>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 my-1">
              <code className="text-xs font-mono text-[#18181B] bg-white border border-[#E5E0D8] px-3 py-2 truncate flex-1">
                {inviteUrl}
              </code>
              <button
                type="button"
                onClick={() => copyToClipboard(inviteUrl, 'link')}
                className="px-3 py-2 bg-[#18181B] hover:bg-[#27272A] text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedType === 'link' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#DCFCE7]" />
                    <span>Copied Link</span>
                  </>
                ) : (
                  <>
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Copy Invite Link</span>
                  </>
                )}
              </button>
            </div>
            <div className="text-xs text-[#57534E] mt-1">
              Opening this link automatically pre-fills the invite code upon login.
            </div>
          </div>
        </div>

        {/* Members Roster & Shared Accounts Summary */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 pt-6">
          <div className="lg:col-span-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#18181B] flex items-center gap-2">
                <Users className="w-4 h-4 text-[#0F5338]" />
                <span>Equal Family Collaborators ({family.memberNames.length})</span>
              </h3>
            </div>
            <div className="divide-y divide-[#E5E0D8] border border-[#E5E0D8]">
              {family.memberNames.map((memberLabel, index) => {
                const memberUid = family.memberIds[index] || '';
                const isYou = memberUid === profile.uid;
                return (
                  <div
                    key={memberUid || index}
                    className="px-4 py-3 flex items-center justify-between text-xs bg-white"
                  >
                    <span className="font-medium text-[#18181B]">{memberLabel}</span>
                    <span className="text-[#57534E] font-mono">
                      {isYou ? 'You · Equal Collaborator' : 'Equal Collaborator'}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-[#18181B]">
                Accounts Visible in Family ({familyAccounts.length})
              </h3>
              <span className="font-mono text-sm font-semibold tabular-nums text-[#0F5338]">
                Total: {formatCurrency(totalFamilyBalance, currencySymbol)}
              </span>
            </div>
            {familyAccounts.length === 0 ? (
              <div className="border border-[#E5E0D8] bg-[#FAF8F5] p-6 text-center">
                <p className="text-xs text-[#57534E] mb-3">
                  No shared family accounts or family-visible personal accounts yet.
                </p>
                <button
                  type="button"
                  onClick={onOpenNewFamilyAccount}
                  className="px-3 py-1.5 bg-[#0F5338] text-white text-xs font-medium cursor-pointer"
                >
                  Create First Family Account
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#E5E0D8] border border-[#E5E0D8]">
                {familyAccounts.map((acc) => {
                  const isSharedPersonal = acc.scope === 'personal';
                  const isOwn = acc.ownerId === profile.uid;
                  return (
                    <div
                      key={acc.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 text-xs bg-white"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-[#18181B]">{acc.name}</span>
                        <span className="text-[#57534E] ml-2 capitalize">· {acc.category}</span>
                        {isSharedPersonal && (
                          <span className="text-[#57534E] ml-2">
                            · {isOwn ? 'Your Personal (Visible)' : `Shared by ${acc.ownerName || 'Member'} · View-Only`}
                          </span>
                        )}
                      </div>
                      <span className="font-mono font-semibold tabular-nums text-[#18181B] shrink-0">
                        {formatCurrency(acc.balance, currencySymbol)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

interface AdminApprovalSectionProps {
  currentAdmin: UserProfile;
  users: UserProfile[];
  onUpdateUserStatus: (targetUid: string, status: ApprovalStatus, role: UserRole) => Promise<void>;
}

export const AdminApprovalSection: React.FC<AdminApprovalSectionProps> = ({
  currentAdmin,
  users,
  onUpdateUserStatus,
}) => {
  const [updatingUid, setUpdatingUid] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved'>('all');

  const pendingCount = users.filter((u) => u.status === 'pending').length;
  const approvedCount = users.filter((u) => u.status === 'approved').length;

  const filteredUsers = users.filter((u) => {
    if (filter === 'pending') return u.status === 'pending';
    if (filter === 'approved') return u.status === 'approved';
    return true;
  });

  const handleAction = async (uid: string, status: ApprovalStatus, role: UserRole) => {
    setUpdatingUid(uid);
    try {
      await onUpdateUserStatus(uid, status, role);
    } finally {
      setUpdatingUid(null);
    }
  };

  return (
    <div className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-[#E5E0D8] mb-6">
        <div>
          <div className="text-xs text-[#57534E] mb-1">
            Server-Side Access Gatekeeper · {pendingCount} Pending · {approvedCount} Approved
          </div>
          <h2 className="font-display text-2xl font-semibold text-[#18181B]">
            Administrator Approval Panel
          </h2>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center gap-1 p-1 bg-[#FAF8F5] border border-[#E5E0D8] self-start sm:self-auto">
          {(
            [
              { id: 'all', label: `All (${users.length})` },
              { id: 'pending', label: `Pending (${pendingCount})` },
              { id: 'approved', label: `Approved (${approvedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-[#18181B] text-white'
                  : 'text-[#57534E] hover:text-[#18181B]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[#E5E0D8] text-xs text-[#57534E]">
              <th className="py-3 pr-4 font-medium">User</th>
              <th className="py-3 px-4 font-medium">Email</th>
              <th className="py-3 px-4 font-medium">Role &amp; Gate Status</th>
              <th className="py-3 px-4 font-medium">Family Space</th>
              <th className="py-3 px-4 font-medium">Registered</th>
              <th className="py-3 pl-4 font-medium text-right">Access Controls</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E0D8] text-sm">
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-xs text-[#57534E]">
                  No user profiles match the selected filter.
                </td>
              </tr>
            ) : (
              filteredUsers.map((u) => {
                const isSelf = u.uid === currentAdmin.uid;
                const isBusy = updatingUid === u.uid;
                return (
                  <tr key={u.uid} className="hover:bg-[#FAF8F5] transition-colors">
                    <td className="py-3.5 pr-4 font-medium text-[#18181B]">
                      {u.displayName}
                      {isSelf && (
                        <span className="text-xs text-[#57534E] font-normal ml-1.5">(You)</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-[#57534E]">{u.email}</td>
                    <td className="py-3.5 px-4 text-xs">
                      <span
                        className={`font-semibold ${
                          u.status === 'approved'
                            ? 'text-[#15803D]'
                            : u.status === 'pending'
                            ? 'text-[#B45309]'
                            : 'text-[#B91C1C]'
                        }`}
                      >
                        {u.status === 'approved'
                          ? 'Approved'
                          : u.status === 'pending'
                          ? 'Pending Review'
                          : 'Declined'}
                      </span>
                      <span className="text-[#57534E] mx-1.5">·</span>
                      <span className="text-[#57534E] capitalize">{u.role}</span>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-[#57534E]">
                      {u.familyId ? u.familyId : '—'}
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-[#57534E] tabular-nums">
                      {formatDateDisplay(u.createdAt.slice(0, 10))}
                    </td>
                    <td className="py-3.5 pl-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        {u.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAction(u.uid, 'approved', u.role)}
                            className="px-2.5 py-1 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                        )}

                        {u.status === 'approved' && !isSelf && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAction(u.uid, 'pending', u.role)}
                            className="px-2.5 py-1 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#B45309] text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Set Pending</span>
                          </button>
                        )}

                        {!isSelf && u.status === 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleAction(
                                u.uid,
                                u.status,
                                u.role === 'admin' ? 'user' : 'admin'
                              )
                            }
                            className="px-2.5 py-1 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            <Shield className="w-3.5 h-3.5" />
                            <span>{u.role === 'admin' ? 'Remove Admin' : 'Make Admin'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
