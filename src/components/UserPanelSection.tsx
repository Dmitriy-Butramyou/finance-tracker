import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  KeyRound,
  Lock,
  Mail,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import {
  FamilyWorkspace,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types/finance';
import { formatDateDisplay, isValidEmail, normalizeEmail } from '../utils/formatters';
import { CurrencySettingsCard } from './CurrencySettings';

interface DeleteAccountModalProps {
  isOpen: boolean;
  profile: UserProfile;
  family: FamilyWorkspace | null;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

const DeleteAccountModal: React.FC<DeleteAccountModalProps> = ({
  isOpen,
  profile,
  family,
  onClose,
  onConfirm,
}) => {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setError(null);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const otherFamilyMembersCount = family ? Math.max(0, family.memberIds.length - 1) : 0;
  const willDeleteFamily = Boolean(family && family.memberIds.length <= 1);

  const handleConfirmDelete = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await onConfirm();
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete account.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-account-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-lg w-full p-6">
        <div className="flex items-center justify-between pb-4 border-b border-[#E5E0D8] mb-5">
          <div className="flex items-center gap-2 text-[#B91C1C]">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h3
              id="delete-account-modal-title"
              className="font-display text-lg font-semibold text-[#18181B]"
            >
              Permanently Delete Your Account?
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

        <div className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3.5 text-xs font-medium mb-4">
          This action is permanent and cannot be undone.
        </div>

        <div className="text-xs text-[#57534E] space-y-2.5 mb-5">
          <p className="text-[#18181B] font-medium">
            Confirming will immediately and irreversibly perform the following actions:
          </p>
          <ul className="list-disc pl-5 space-y-1.5 leading-relaxed">
            <li>
              Permanently delete your user profile (
              <span className="font-mono text-[#18181B]">{profile.email}</span>) and revoke all
              active sessions.
            </li>
            <li>
              Permanently delete all of your Personal accounts and Personal ledger entries.
            </li>
            {!family ? (
              <li>
                You do not belong to a Family workspace, so no shared household workspaces are
                affected.
              </li>
            ) : willDeleteFamily ? (
              <li className="text-[#B91C1C] font-medium">
                Because you are the sole participant in &ldquo;{family.name}&rdquo;, the Family
                workspace and all its shared family accounts and ledger entries will also be
                permanently deleted.
              </li>
            ) : (
              <li>
                Remove you from &ldquo;{family.name}&rdquo; while preserving the Family workspace,
                its shared accounts, balances, and ledger history intact for the other{' '}
                {otherFamilyMembersCount} participant{otherFamilyMembersCount === 1 ? '' : 's'}.
              </li>
            )}
          </ul>
        </div>

        {error && (
          <div
            role="alert"
            className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4"
          >
            {error}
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
            type="button"
            disabled={submitting}
            onClick={() => {
              void handleConfirmDelete();
            }}
            className="px-4 py-2 bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{submitting ? 'Deleting Account...' : 'Yes, Permanently Delete Account'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

interface UserPanelSectionProps {
  profile: UserProfile;
  family: FamilyWorkspace | null;
  isSoleAdminWithOtherUsers: boolean;
  onUpdateDisplayName: (displayName: string) => Promise<void>;
  onUpdateEmail: (email: string, currentPassword?: string) => Promise<void>;
  onUpdatePassword: (newPassword: string, currentPassword?: string) => Promise<void>;
  onUpdateCurrencySymbol: (symbol: string) => Promise<void>;
  onDeleteAccount: () => Promise<void>;
}

export const UserPanelSection: React.FC<UserPanelSectionProps> = ({
  profile,
  family,
  isSoleAdminWithOtherUsers,
  onUpdateDisplayName,
  onUpdateEmail,
  onUpdatePassword,
  onUpdateCurrencySymbol,
  onDeleteAccount,
}) => {
  // Display name state (preserves unsaved edits across background state refreshes)
  const [displayName, setDisplayName] = useState(profile.displayName);
  const lastSyncedNameRef = useRef(profile.displayName);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    if (profile.displayName !== lastSyncedNameRef.current) {
      setDisplayName((current) =>
        current === lastSyncedNameRef.current ? profile.displayName : current
      );
      lastSyncedNameRef.current = profile.displayName;
    }
  }, [profile.displayName]);

  // Email state (preserves unsaved edits across background state refreshes)
  const [emailInput, setEmailInput] = useState(profile.email);
  const lastSyncedEmailRef = useRef(profile.email);
  const [emailCurrentPassword, setEmailCurrentPassword] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);

  useEffect(() => {
    if (profile.email !== lastSyncedEmailRef.current) {
      setEmailInput((current) =>
        current === lastSyncedEmailRef.current ? profile.email : current
      );
      lastSyncedEmailRef.current = profile.email;
    }
  }, [profile.email]);

  // Password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // Delete Account modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const signInMethodsLabel =
    profile.hasPassword && profile.hasGoogle
      ? 'Email & Password · Google'
      : profile.hasPassword
      ? 'Email & Password'
      : profile.hasGoogle
      ? 'Google Sign-In'
      : 'Active Session';

  const otherFamilyMembersCount = family ? Math.max(0, family.memberIds.length - 1) : 0;
  const willDeleteFamily = Boolean(family && family.memberIds.length <= 1);

  const handleDisplayNameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNameError(null);
    const trimmed = displayName.trim();
    if (!trimmed || trimmed.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH) {
      setNameError('Please provide your full name (1–100 characters).');
      return;
    }

    setNameBusy(true);
    try {
      await onUpdateDisplayName(trimmed);
      setDisplayName(trimmed);
      lastSyncedNameRef.current = trimmed;
    } catch (err: unknown) {
      setNameError(err instanceof Error ? err.message : 'Failed to update display name.');
    } finally {
      setNameBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError(null);
    const normalized = normalizeEmail(emailInput);
    if (!isValidEmail(normalized)) {
      setEmailError('Please enter a valid email address.');
      return;
    }
    if (normalized === normalizeEmail(profile.email)) {
      setEmailError('New email address must be different from your current email.');
      return;
    }
    if (profile.hasPassword && !emailCurrentPassword) {
      setEmailError('Please enter your current password to confirm this email change.');
      return;
    }

    setEmailBusy(true);
    try {
      await onUpdateEmail(normalized, profile.hasPassword ? emailCurrentPassword : undefined);
      setEmailInput(normalized);
      lastSyncedEmailRef.current = normalized;
      setEmailCurrentPassword('');
    } catch (err: unknown) {
      setEmailError(err instanceof Error ? err.message : 'Failed to update email address.');
    } finally {
      setEmailBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);

    if (profile.hasPassword && !currentPassword) {
      setPasswordError('Please enter your current password.');
      return;
    }
    if (
      newPassword.length < VALIDATION_LIMITS.PASSWORD_MIN_LENGTH ||
      newPassword.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH
    ) {
      setPasswordError(
        `Password must be between ${VALIDATION_LIMITS.PASSWORD_MIN_LENGTH} and ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`
      );
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('New password and confirmation do not match.');
      return;
    }
    if (profile.hasPassword && newPassword === currentPassword) {
      setPasswordError('New password must be different from your current password.');
      return;
    }

    setPasswordBusy(true);
    try {
      await onUpdatePassword(newPassword, profile.hasPassword ? currentPassword : undefined);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. PROFILE OVERVIEW CARD */}
      <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 pb-6 border-b border-[#E5E0D8]">
          <div>
            <div className="text-xs text-[#57534E] mb-1">
              Account Settings &amp; Security ·{' '}
              <span className="capitalize">{profile.role}</span>
            </div>
            <h2 className="font-display text-2xl font-semibold text-[#18181B]">User Panel</h2>
            <p className="text-sm text-[#57534E] mt-1">
              Manage your profile identity, display currency, login credentials, and account lifecycle.
            </p>
          </div>
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] px-4 py-2.5 shrink-0 self-start">
            <div className="text-xs text-[#57534E]">Display Currency</div>
            <div className="font-mono text-base font-semibold text-[#18181B] mt-0.5">
              {profile.currencySymbol}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-6">
          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Display Name</div>
            <div className="text-sm font-semibold text-[#18181B]">{profile.displayName}</div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Email Address</div>
            <div className="font-mono text-xs sm:text-sm text-[#18181B] break-all">
              {profile.email}
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Sign-In Methods</div>
            <div className="text-sm font-medium text-[#18181B]">{signInMethodsLabel}</div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Family Membership</div>
            <div className="text-sm font-medium text-[#18181B]">
              {family
                ? `${family.name} (${family.memberIds.length} member${
                    family.memberIds.length === 1 ? '' : 's'
                  })`
                : 'Personal Workspace Only'}
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Member Since</div>
            <div className="font-mono text-sm tabular-nums text-[#18181B]">
              {formatDateDisplay(profile.createdAt.slice(0, 10))}
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4">
            <div className="text-xs text-[#57534E] mb-1">Account Role &amp; Status</div>
            <div className="text-sm font-medium text-[#18181B]">
              <span className="capitalize">{profile.role}</span>
              <span className="text-[#57534E] mx-1.5">·</span>
              <span className="capitalize text-[#15803D]">{profile.status}</span>
            </div>
          </div>
        </div>
      </section>

      {/* 2. DISPLAY CURRENCY SETTINGS */}
      <CurrencySettingsCard
        currencySymbol={profile.currencySymbol}
        onUpdateCurrencySymbol={onUpdateCurrencySymbol}
      />

      {/* 3. DISPLAY NAME & EMAIL GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Display Name Form Card */}
        <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 pb-4 border-b border-[#E5E0D8] mb-5">
              <UserIcon className="w-4 h-4 text-[#0F5338]" />
              <h3 className="font-display text-lg font-semibold text-[#18181B]">Display Name</h3>
            </div>
            <p className="text-xs text-[#57534E] mb-4 leading-relaxed">
              Your display name is shown in the workspace toolbar, on ledger entries you record,
              and inside your Family collaborator roster.
            </p>

            {nameError && (
              <div
                role="alert"
                className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4"
              >
                {nameError}
              </div>
            )}

            <form onSubmit={handleDisplayNameSubmit} className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="user-panel-display-name"
                    className="block text-xs font-medium text-[#18181B]"
                  >
                    Full Name
                  </label>
                  <span className="text-xs text-[#57534E] font-mono tabular-nums">
                    {displayName.trim().length}/{VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}
                  </span>
                </div>
                <input
                  id="user-panel-display-name"
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}
                  value={displayName}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    setNameError(null);
                  }}
                  placeholder="e.g. Clara Beaumont"
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={nameBusy}
                  className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {nameBusy ? 'Saving...' : 'Save Display Name'}
                </button>
              </div>
            </form>
          </div>
        </section>

        {/* Email Address Form Card */}
        <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 pb-4 border-b border-[#E5E0D8] mb-5">
              <Mail className="w-4 h-4 text-[#0F5338]" />
              <h3 className="font-display text-lg font-semibold text-[#18181B]">Email Address</h3>
            </div>
            <p className="text-xs text-[#57534E] mb-4 leading-relaxed">
              Update the email address used for signing in. Updating your email rotates your
              session and signs out other active browsers.
            </p>

            {profile.hasGoogle && (
              <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3 text-xs text-[#57534E] mb-4 leading-relaxed">
                Google Sign-In remains linked via your Google account ID even if you change your
                ledger email address.
              </div>
            )}

            {emailError && (
              <div
                role="alert"
                className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4"
              >
                {emailError}
              </div>
            )}

            <form onSubmit={handleEmailSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="user-panel-email"
                  className="block text-xs font-medium text-[#18181B] mb-1.5"
                >
                  New Email Address
                </label>
                <input
                  id="user-panel-email"
                  type="email"
                  required
                  autoComplete="email"
                  maxLength={VALIDATION_LIMITS.EMAIL_MAX_LENGTH}
                  value={emailInput}
                  onChange={(e) => {
                    setEmailInput(e.target.value);
                    setEmailError(null);
                  }}
                  placeholder="name@example.com"
                  className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm font-mono text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                />
              </div>

              {profile.hasPassword && (
                <div>
                  <label
                    htmlFor="user-panel-email-current-password"
                    className="block text-xs font-medium text-[#18181B] mb-1.5"
                  >
                    Current Password
                  </label>
                  <input
                    id="user-panel-email-current-password"
                    type="password"
                    required
                    autoComplete="current-password"
                    value={emailCurrentPassword}
                    onChange={(e) => {
                      setEmailCurrentPassword(e.target.value);
                      setEmailError(null);
                    }}
                    placeholder="Confirm with your current password"
                    className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
                  />
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={emailBusy}
                  className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {emailBusy ? 'Updating...' : 'Update Email'}
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>

      {/* 3. PASSWORD FORM CARD */}
      <section className="bg-white border border-[#E5E0D8] p-6 lg:p-8">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E5E0D8] mb-5">
          <KeyRound className="w-4 h-4 text-[#0F5338]" />
          <h3 className="font-display text-lg font-semibold text-[#18181B]">
            {profile.hasPassword ? 'Change Password' : 'Set Account Password'}
          </h3>
        </div>

        <p className="text-xs text-[#57534E] mb-4 leading-relaxed max-w-2xl">
          {profile.hasPassword
            ? 'Choose a strong password between 8 and 128 characters. Your current password is required to authorize the change.'
            : 'Your account currently signs in with Google only. Setting an account password enables email and password sign-in alongside Google.'}
        </p>

        {passwordError && (
          <div
            role="alert"
            className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs mb-4"
          >
            {passwordError}
          </div>
        )}

        <form onSubmit={handlePasswordSubmit} className="space-y-4 max-w-2xl">
          {profile.hasPassword && (
            <div>
              <label
                htmlFor="user-panel-current-password"
                className="block text-xs font-medium text-[#18181B] mb-1.5"
              >
                Current Password
              </label>
              <input
                id="user-panel-current-password"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  setPasswordError(null);
                }}
                placeholder="Enter your current password"
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="user-panel-new-password"
                className="block text-xs font-medium text-[#18181B] mb-1.5"
              >
                New Password
              </label>
              <input
                id="user-panel-new-password"
                type="password"
                required
                autoComplete="new-password"
                minLength={VALIDATION_LIMITS.PASSWORD_MIN_LENGTH}
                maxLength={VALIDATION_LIMITS.PASSWORD_MAX_LENGTH}
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setPasswordError(null);
                }}
                placeholder="8–128 characters"
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>

            <div>
              <label
                htmlFor="user-panel-confirm-password"
                className="block text-xs font-medium text-[#18181B] mb-1.5"
              >
                Confirm New Password
              </label>
              <input
                id="user-panel-confirm-password"
                type="password"
                required
                autoComplete="new-password"
                minLength={VALIDATION_LIMITS.PASSWORD_MIN_LENGTH}
                maxLength={VALIDATION_LIMITS.PASSWORD_MAX_LENGTH}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setPasswordError(null);
                }}
                placeholder="Re-enter new password"
                className="w-full px-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
          </div>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3 flex items-start gap-2 text-xs text-[#57534E]">
            <Lock className="w-3.5 h-3.5 text-[#0F5338] shrink-0 mt-0.5" />
            <span>
              Updating your password will sign out all other active sessions on other devices
              while keeping this browser session signed in.
            </span>
          </div>

          <div className="pt-2">
            <button
              type="submit"
              disabled={passwordBusy}
              className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            >
              {passwordBusy
                ? 'Updating...'
                : profile.hasPassword
                ? 'Update Password'
                : 'Set Account Password'}
            </button>
          </div>
        </form>
      </section>

      {/* 4. DANGER ZONE CARD */}
      <section className="bg-white border border-[#B91C1C]/30 p-6 lg:p-8">
        <div className="pb-4 border-b border-[#E5E0D8] mb-5">
          <div className="text-xs font-mono text-[#B91C1C] mb-1">
            Danger Zone · Irreversible Action
          </div>
          <div className="flex items-center gap-2 text-[#B91C1C]">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <h3 className="font-display text-xl font-semibold text-[#B91C1C]">Delete Account</h3>
          </div>
        </div>

        <p className="text-sm text-[#57534E] leading-relaxed mb-4 max-w-3xl">
          Permanently delete your account, active sessions, and all Personal accounts and
          ledger entries. This action is irreversible and cannot be recovered.
        </p>

        {/* Dynamic Family Impact Notice */}
        <div
          className={`p-4 text-xs leading-relaxed mb-5 border ${
            willDeleteFamily
              ? 'bg-[#FEE2E2] border-[#B91C1C]/30 text-[#B91C1C]'
              : 'bg-[#FAF8F5] border-[#E5E0D8] text-[#18181B]'
          }`}
        >
          {!family ? (
            <span>
              <strong>Personal Data Only:</strong> You are not currently in a Family workspace.
              Deleting your account will permanently erase your profile and all personal accounts
              and ledger history.
            </span>
          ) : willDeleteFamily ? (
            <span>
              <strong>Family Workspace Will Be Deleted:</strong> You are the only participant in
              &ldquo;{family.name}&rdquo;. Deleting your account will also permanently delete
              &ldquo;{family.name}&rdquo; along with all its shared family accounts and ledger
              entries.
            </span>
          ) : (
            <span>
              <strong>Family Workspace Will Remain Intact:</strong> &ldquo;{family.name}&rdquo;
              will remain active and untouched for the other {otherFamilyMembersCount} participant
              {otherFamilyMembersCount === 1 ? '' : 's'}, including all shared family accounts,
              balances, and ledger history.
            </span>
          )}
        </div>

        {isSoleAdminWithOtherUsers && (
          <div
            role="alert"
            className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3.5 text-xs mb-5 leading-relaxed"
          >
            You are currently the only approved Administrator while other user accounts exist.
            Promote another approved user to Administrator in <strong>Admin Gate</strong> before
            deleting your account.
          </div>
        )}

        <button
          type="button"
          disabled={isSoleAdminWithOtherUsers}
          onClick={() => setDeleteModalOpen(true)}
          className="px-4 py-2 bg-[#B91C1C] hover:bg-[#991B1B] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Delete My Account</span>
        </button>
      </section>

      <DeleteAccountModal
        isOpen={deleteModalOpen}
        profile={profile}
        family={family}
        onClose={() => setDeleteModalOpen(false)}
        onConfirm={onDeleteAccount}
      />
    </div>
  );
};
