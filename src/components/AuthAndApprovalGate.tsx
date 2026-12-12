import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  HardDrive,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api } from '../api';
import {
  DEFAULT_CURRENCY_SYMBOL,
  GuestDataSummary,
  UserProfile,
  VALIDATION_LIMITS,
} from '../types/finance';
import { formatCurrency } from '../utils/formatters';

export const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: 'Google Sign-In is not enabled on this server yet.',
  invalid_oauth_state: 'Google Sign-In session expired or was invalid. Please try again.',
  google_token_exchange_failed: 'Could not complete Google Sign-In. Please try again.',
  google_missing_token: 'Google Sign-In did not return an access token.',
  google_userinfo_failed: 'Could not verify your Google profile. Please try again.',
  google_unverified_email: 'Your Google account email must be verified to sign in.',
};

export function getAuthErrorMessage(code: string): string {
  return AUTH_ERROR_MESSAGES[code] || 'Authentication failed. Please try again.';
}

interface AuthFormContentProps {
  mode: 'signin' | 'signup';
  onModeChange: (nextMode: 'signin' | 'signup') => void;
  email: string;
  onEmailChange: (value: string) => void;
  password: string;
  onPasswordChange: (value: string) => void;
  displayName: string;
  onDisplayNameChange: (value: string) => void;
  loading: boolean;
  onLoadingChange: (loading: boolean) => void;
  googleEnabled: boolean;
  errorMsg: string | null;
  onErrorChange: (msg: string | null) => void;
  pendingInviteCode?: string | null;
  guestSummary?: GuestDataSummary;
  currencySymbol?: string;
  onAuthSuccess: (user: UserProfile) => void;
  showInviteCallout?: boolean;
}

const AuthFormContent: React.FC<AuthFormContentProps> = ({
  mode,
  onModeChange,
  email,
  onEmailChange,
  password,
  onPasswordChange,
  displayName,
  onDisplayNameChange,
  loading,
  onLoadingChange,
  googleEnabled,
  errorMsg,
  onErrorChange,
  pendingInviteCode,
  guestSummary,
  currencySymbol,
  onAuthSuccess,
  showInviteCallout = false,
}) => {
  const hasGuestRecords = Boolean(
    guestSummary && (guestSummary.accountCount > 0 || guestSummary.entryCount > 0)
  );

  const handleGoogleLogin = () => {
    onErrorChange(null);
    const inviteQuery = pendingInviteCode
      ? `?invite=${encodeURIComponent(pendingInviteCode)}`
      : '';
    window.location.href = `/api/auth/google${inviteQuery}`;
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    onErrorChange(null);

    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim();

    if (!trimmedEmail || trimmedEmail.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH) {
      onErrorChange('Please enter a valid email address.');
      return;
    }
    if (
      mode === 'signup' &&
      (password.length < VALIDATION_LIMITS.PASSWORD_MIN_LENGTH ||
        password.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH)
    ) {
      onErrorChange(
        `Password must be between ${VALIDATION_LIMITS.PASSWORD_MIN_LENGTH} and ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`
      );
      return;
    }
    if (mode === 'signin' && password.length < 1) {
      onErrorChange('Please enter your password.');
      return;
    }
    if (
      mode === 'signup' &&
      (!trimmedName || trimmedName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH)
    ) {
      onErrorChange('Please provide your full name (1–100 characters).');
      return;
    }

    onLoadingChange(true);
    try {
      const res =
        mode === 'signup'
          ? await api.register({
              email: trimmedEmail,
              password,
              displayName: trimmedName,
              ...(currencySymbol ? { currencySymbol } : {}),
            })
          : await api.login({
              email: trimmedEmail,
              password,
            });
      onAuthSuccess(res.user);
    } catch (err: unknown) {
      onErrorChange(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      onLoadingChange(false);
    }
  };

  return (
    <>
      {/* Mode Segmented Switch */}
      <div className="grid grid-cols-2 gap-1 p-1 bg-[#FAF8F5] border border-[#E5E0D8] mb-5">
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            onModeChange('signin');
            onErrorChange(null);
          }}
          className={`py-2 px-4 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
            mode === 'signin'
              ? 'bg-white text-[#18181B] border border-[#E5E0D8]'
              : 'text-[#57534E] hover:text-[#18181B]'
          }`}
        >
          Sign In
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={() => {
            onModeChange('signup');
            onErrorChange(null);
          }}
          className={`py-2 px-4 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
            mode === 'signup'
              ? 'bg-white text-[#18181B] border border-[#E5E0D8]'
              : 'text-[#57534E] hover:text-[#18181B]'
          }`}
        >
          Create Account
        </button>
      </div>

      {/* Sync-ready Guest Data Notice */}
      {hasGuestRecords && guestSummary && (
        <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-3.5 text-xs text-[#18181B] mb-5 flex items-start gap-2.5 leading-relaxed">
          <HardDrive className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
          <span>
            <strong className="font-semibold">Sync ready:</strong> Your{' '}
            <span className="font-mono font-semibold tabular-nums">
              {guestSummary.accountCount}
            </span>{' '}
            local account{guestSummary.accountCount === 1 ? '' : 's'} and{' '}
            <span className="font-mono font-semibold tabular-nums">
              {guestSummary.entryCount}
            </span>{' '}
            ledger entr{guestSummary.entryCount === 1 ? 'y' : 'ies'} will migrate automatically
            once your account is approved.
          </span>
        </div>
      )}

      {/* Optional Invite Notice (used in modal) */}
      {showInviteCallout && pendingInviteCode && (
        <div className="bg-[#F3F0EA] border border-[#E5E0D8] p-3.5 text-xs text-[#18181B] mb-5 leading-relaxed">
          <span className="text-[#57534E]">Family invitation detected: </span>
          <span className="font-mono font-semibold text-[#0F5338]">{pendingInviteCode}</span>
          <span className="text-[#57534E]">
            {' '}
            — you can join this Family workspace right after signing in.
          </span>
        </div>
      )}

      {/* Google Login CTA (shown when server OAuth is configured) */}
      {googleEnabled && (
        <>
          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="w-full py-2.5 px-4 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-sm font-medium flex items-center justify-center gap-3 transition-colors cursor-pointer disabled:opacity-50 mb-5"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              />
            </svg>
            <span>Continue with Google</span>
          </button>

          <div className="relative flex py-1.5 items-center mb-5">
            <div className="flex-grow border-t border-[#E5E0D8]" />
            <span className="flex-shrink mx-4 text-xs text-[#57534E]">or use email</span>
            <div className="flex-grow border-t border-[#E5E0D8]" />
          </div>
        </>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3.5 text-xs mb-5"
        >
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleEmailAuth} className="space-y-4">
        {mode === 'signup' && (
          <div>
            <label
              htmlFor="auth-display-name"
              className="block text-xs font-medium text-[#18181B] mb-1.5"
            >
              Full Name
            </label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="auth-display-name"
                type="text"
                required
                autoComplete="name"
                maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}
                value={displayName}
                onChange={(e) => onDisplayNameChange(e.target.value)}
                placeholder="e.g. Clara Beaumont"
                className="w-full pl-9 pr-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
              />
            </div>
          </div>
        )}

        <div>
          <label
            htmlFor="auth-email"
            className="block text-xs font-medium text-[#18181B] mb-1.5"
          >
            Email Address
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              maxLength={VALIDATION_LIMITS.EMAIL_MAX_LENGTH}
              value={email}
              onChange={(e) => onEmailChange(e.target.value)}
              placeholder="name@example.com"
              className="w-full pl-9 pr-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="auth-password"
            className="block text-xs font-medium text-[#18181B] mb-1.5"
          >
            Password
          </label>
          <div className="relative">
            <KeyRound className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              id="auth-password"
              type="password"
              required
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              minLength={mode === 'signup' ? VALIDATION_LIMITS.PASSWORD_MIN_LENGTH : 1}
              maxLength={VALIDATION_LIMITS.PASSWORD_MAX_LENGTH}
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              placeholder={mode === 'signup' ? 'Minimum 8 characters' : 'Enter your password'}
              className="w-full pl-9 pr-3 py-2 bg-[#FAF8F5] border border-[#E5E0D8] text-sm text-[#18181B] focus:outline-none focus:border-[#0F5338]"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 px-4 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
        >
          <span>
            {loading
              ? 'Authenticating...'
              : mode === 'signin'
              ? 'Sign In with Email'
              : 'Register & Request Approval'}
          </span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>
    </>
  );
};

export interface AuthModalProps {
  isOpen: boolean;
  initialMode: 'signin' | 'signup';
  pendingInviteCode?: string;
  guestSummary?: GuestDataSummary;
  currencySymbol?: string;
  initialError?: string;
  onClose: () => void;
  onAuthSuccess: (user: UserProfile) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  initialMode,
  pendingInviteCode,
  guestSummary,
  currencySymbol,
  initialError,
  onClose,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<'signin' | 'signup'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError || null);
  const wasOpenRef = useRef(false);

  // Reset mode & initial error ONLY when transitioning from closed -> open (never on background refreshes)
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setMode(initialMode);
    setErrorMsg(initialError || null);
    setPassword('');
  }, [isOpen, initialMode, initialError]);

  useEffect(() => {
    if (!isOpen) return;
    let mounted = true;
    api
      .getAuthProviders()
      .then((res) => {
        if (mounted) setGoogleEnabled(Boolean(res.googleEnabled));
      })
      .catch(() => {
        // Default to email/password only if provider check fails
      });
    return () => {
      mounted = false;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !loading) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, loading, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-[#E5E0D8] max-w-md w-full p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E5E0D8] mb-5">
          <div>
            <div className="text-xs text-[#57534E] mb-0.5">FinTrack · Account Sync</div>
            <h2
              id="auth-modal-title"
              className="font-display text-xl font-semibold text-[#18181B]"
            >
              {mode === 'signin' ? 'Sign in to your ledger' : 'Create your ledger account'}
            </h2>
            <p className="text-xs text-[#57534E] mt-1">
              {mode === 'signin'
                ? googleEnabled
                  ? 'Authenticate with Google or your registered email credentials.'
                  : 'Authenticate with your registered email credentials.'
                : 'New accounts start pending approval. Your local guest data stays safe.'}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            disabled={loading}
            onClick={onClose}
            className="text-[#57534E] hover:text-[#18181B] p-1 cursor-pointer disabled:opacity-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <AuthFormContent
          mode={mode}
          onModeChange={setMode}
          email={email}
          onEmailChange={setEmail}
          password={password}
          onPasswordChange={setPassword}
          displayName={displayName}
          onDisplayNameChange={setDisplayName}
          loading={loading}
          onLoadingChange={setLoading}
          googleEnabled={googleEnabled}
          errorMsg={errorMsg}
          onErrorChange={setErrorMsg}
          pendingInviteCode={pendingInviteCode}
          guestSummary={guestSummary}
          currencySymbol={currencySymbol}
          onAuthSuccess={onAuthSuccess}
          showInviteCallout
        />
      </div>
    </div>
  );
};

interface AuthScreenProps {
  pendingInviteCode: string | null;
  guestSummary?: GuestDataSummary;
  currencySymbol?: string;
  onAuthSuccess: (user: UserProfile) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  pendingInviteCode,
  guestSummary,
  currencySymbol,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('auth_error');
    if (code) {
      params.delete('auth_error');
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
      );
      return getAuthErrorMessage(code);
    }
    return null;
  });

  useEffect(() => {
    let mounted = true;
    api
      .getAuthProviders()
      .then((res) => {
        if (mounted) setGoogleEnabled(Boolean(res.googleEnabled));
      })
      .catch(() => {
        // Default to email/password only if provider check fails
      });
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col justify-between">
      {/* Top Minimal Header */}
      <header className="w-full border-b border-[#E5E0D8] bg-white px-6 py-4 flex items-center justify-between">
        <span className="font-display text-lg font-semibold tracking-tight text-[#18181B]">
          FinTrack
        </span>
        <span className="text-xs text-[#57534E] font-mono">
          Self-Hosted Private &amp; Family Ledger
        </span>
      </header>

      {/* Main Split Container */}
      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 bg-white border border-[#E5E0D8] items-stretch">
          {/* Left Editorial Briefing Column */}
          <div className="lg:col-span-6 p-8 lg:p-12 bg-[#F3F0EA] border-b lg:border-b-0 lg:border-r border-[#E5E0D8] flex flex-col justify-between">
            <div>
              <div className="text-xs text-[#57534E] mb-4">
                Personal &amp; Household Wealth Ledger
              </div>
              <h1 className="font-display text-3xl lg:text-4xl font-semibold text-[#18181B] leading-tight mb-6">
                Disciplined clarity for your personal and family capital.
              </h1>
              <p className="text-sm text-[#57534E] leading-relaxed mb-8">
                Manage personal bank accounts and shared family cash reserves in a self-hosted
                wealth ledger backed by PostgreSQL. Every internal transfer is reconciled inside
                ACID transactions so monthly net growth reflects only genuine income and
                expenditure.
              </p>

              {pendingInviteCode && (
                <div className="bg-white border border-[#E5E0D8] p-4 mb-8">
                  <div className="text-xs text-[#57534E] mb-1">Family Invitation Detected</div>
                  <div className="text-sm font-medium text-[#18181B]">
                    Sign in or register to join Family Workspace{' '}
                    <span className="font-mono font-semibold text-[#0F5338]">
                      {pendingInviteCode}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-5 pt-4 border-t border-[#E5E0D8]">
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">
                    01. Strict Workspace Isolation
                  </div>
                  <div className="text-xs text-[#57534E] mt-1">
                    Personal accounts stay strictly private to you (or view-only if shared),
                    while Family accounts allow equal collaboration among invited members.
                  </div>
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">
                    02. Administrator Approval Gate
                  </div>
                  <div className="text-xs text-[#57534E] mt-1">
                    New accounts begin in a pending verification state. Server-side access
                    controls block all financial reads and writes until approved by the
                    Administrator.
                  </div>
                </div>
                <div>
                  <div className="text-sm font-semibold text-[#18181B]">
                    03. Transfer-Aware Net Growth
                  </div>
                  <div className="text-xs text-[#57534E] mt-1">
                    Cross-transfers between Personal and Family accounts update balances
                    atomically without distorting monthly profit and loss charts.
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-8 mt-8 border-t border-[#E5E0D8] flex items-center justify-between text-xs text-[#57534E]">
              <span>Customizable Display Currency</span>
              <span>PostgreSQL ACID Ledger</span>
            </div>
          </div>

          {/* Right Authentication Column */}
          <div className="lg:col-span-6 p-8 lg:p-12 flex flex-col justify-center">
            <div className="mb-6">
              <h2 className="font-display text-2xl font-semibold text-[#18181B]">
                {mode === 'signin' ? 'Sign in to your ledger' : 'Request ledger access'}
              </h2>
              <p className="text-sm text-[#57534E] mt-1">
                {mode === 'signin'
                  ? googleEnabled
                    ? 'Authenticate with Google or your registered email credentials.'
                    : 'Authenticate with your registered email credentials.'
                  : 'Create an account. New registrations require administrator approval.'}
              </p>
            </div>

            <AuthFormContent
              mode={mode}
              onModeChange={setMode}
              email={email}
              onEmailChange={setEmail}
              password={password}
              onPasswordChange={setPassword}
              displayName={displayName}
              onDisplayNameChange={setDisplayName}
              loading={loading}
              onLoadingChange={setLoading}
              googleEnabled={googleEnabled}
              errorMsg={errorMsg}
              onErrorChange={setErrorMsg}
              pendingInviteCode={pendingInviteCode}
              guestSummary={guestSummary}
              currencySymbol={currencySymbol}
              onAuthSuccess={onAuthSuccess}
            />
          </div>
        </div>
      </main>

      <footer className="w-full border-t border-[#E5E0D8] bg-white px-6 py-4 flex flex-col sm:flex-row items-center justify-between text-xs text-[#57534E] gap-2">
        <span>FinTrack · Personal &amp; Family Wealth Tracker</span>
        <span>Self-Hosted PostgreSQL Backend</span>
      </footer>
    </div>
  );
};

interface ApprovalGateScreenProps {
  profile: UserProfile;
  guestSummary?: GuestDataSummary;
  currencySymbol?: string;
  onRefreshProfile: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const ApprovalGateScreen: React.FC<ApprovalGateScreenProps> = ({
  profile,
  guestSummary,
  currencySymbol,
  onRefreshProfile,
  onSignOut,
}) => {
  const [checking, setChecking] = useState(false);

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRefreshProfile();
    } finally {
      setChecking(false);
    }
  };

  const isRejected = profile.status === 'rejected';
  const hasGuestRecords = Boolean(
    guestSummary && (guestSummary.accountCount > 0 || guestSummary.entryCount > 0)
  );

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col justify-between">
      <header className="w-full border-b border-[#E5E0D8] bg-white px-6 py-4 flex items-center justify-between">
        <span className="font-display text-lg font-semibold tracking-tight text-[#18181B]">
          FinTrack
        </span>
        <button
          type="button"
          onClick={() => {
            void onSignOut();
          }}
          className="inline-flex items-center gap-2 text-xs font-medium text-[#57534E] hover:text-[#18181B] transition-colors cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-xl w-full bg-white border border-[#E5E0D8] p-8 lg:p-10">
          <div className="flex items-center gap-3 mb-4">
            {isRejected ? (
              <ShieldAlert className="w-6 h-6 text-[#B91C1C] shrink-0" />
            ) : (
              <Clock className="w-6 h-6 text-[#B45309] shrink-0" />
            )}
            <span className="text-xs font-mono text-[#57534E]">
              Status: {isRejected ? 'Access Declined' : 'Pending Administrator Approval'}
            </span>
          </div>

          <h1 className="font-display text-2xl lg:text-3xl font-semibold text-[#18181B] mb-3">
            {isRejected
              ? 'Your ledger access request was declined.'
              : 'Your account is awaiting administrator approval.'}
          </h1>

          <p className="text-sm text-[#57534E] leading-relaxed mb-6">
            {isRejected
              ? 'The administrator has restricted access for this profile. Please contact the ledger administrator if you believe this is an error.'
              : 'For security, new registrations start in a restricted verification state. Server-side access controls prohibit reading or writing any financial accounts, ledger entries, or family workspaces until the Administrator approves your profile.'}
          </p>

          <div className="bg-[#FAF8F5] border border-[#E5E0D8] p-4 mb-6 space-y-2 text-xs">
            <div className="flex justify-between gap-4">
              <span className="text-[#57534E]">Account Holder</span>
              <span className="font-medium text-[#18181B]">{profile.displayName}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#57534E]">Registered Email</span>
              <span className="font-mono text-[#18181B]">{profile.email}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-[#57534E]">Security Gate</span>
              <span className="font-mono text-[#B45309]">
                {profile.status === 'pending' ? 'PENDING_ADMIN_REVIEW' : 'ACCESS_REVOKED'}
              </span>
            </div>
          </div>

          {hasGuestRecords && guestSummary && (
            <div className="bg-[#F3F0EA] border border-[#0F5338]/40 p-4 mb-6 flex items-start gap-3 text-xs leading-relaxed">
              <HardDrive className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
              <div className="space-y-1 text-[#18181B]">
                <div className="font-semibold">
                  Your local guest ledger is safely preserved in this browser.
                </div>
                <p className="text-[#57534E]">
                  <span className="font-mono font-medium text-[#18181B] tabular-nums">
                    {guestSummary.accountCount} account{guestSummary.accountCount === 1 ? '' : 's'}
                  </span>{' '}
                  and{' '}
                  <span className="font-mono font-medium text-[#18181B] tabular-nums">
                    {guestSummary.entryCount} ledger entr{guestSummary.entryCount === 1 ? 'y' : 'ies'}
                  </span>{' '}
                  ({formatCurrency(
                    guestSummary.totalBalance,
                    currencySymbol ?? profile.currencySymbol ?? DEFAULT_CURRENCY_SYMBOL
                  )}) will sync automatically as soon as your
                  account is approved. If you sign out now, your local records remain accessible in
                  Guest Mode.
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleCheck}
              disabled={checking}
              className="px-4 py-2 bg-[#0F5338] hover:bg-[#0A3D28] text-white text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
              <span>{checking ? 'Checking Status...' : 'Check Approval Status'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void onSignOut();
              }}
              className="px-4 py-2 bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] text-xs font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{hasGuestRecords ? 'Sign Out to Guest Mode' : 'Sign Out'}</span>
            </button>
          </div>

          <div className="mt-6 pt-6 border-t border-[#E5E0D8] flex items-start gap-2.5 text-xs text-[#57534E]">
            <Lock className="w-4 h-4 text-[#0F5338] shrink-0 mt-0.5" />
            <span>
              Status check active: this screen checks automatically every 10 seconds and unlocks
              your FinTrack dashboard as soon as the Administrator approves your profile.
            </span>
          </div>
        </div>
      </main>

      <footer className="w-full border-t border-[#E5E0D8] bg-white px-6 py-4 flex items-center justify-between text-xs text-[#57534E]">
        <span>FinTrack</span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5 text-[#0F5338]" />
          <span>Server Access Gate Enforced</span>
        </span>
      </footer>
    </div>
  );
};
