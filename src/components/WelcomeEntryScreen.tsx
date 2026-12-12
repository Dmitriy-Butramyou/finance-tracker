import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowRight, Check, HardDrive } from 'lucide-react';
import { api } from '../api';
import {
  VALIDATION_LIMITS,
  type AuthMode,
  type GuestDataSummary,
  type UserProfile,
} from '../types/finance';
import { validateEmailAuthInput } from '../utils/welcomeGate';
import { GoogleAuthButton } from './GoogleAuthButton';

export interface WelcomeEntryScreenProps {
  guestSummary: GuestDataSummary;
  pendingInviteCode: string | null;
  currencySymbol?: string;
  initialMode?: AuthMode;
  initialError?: string;
  noticeMessage?: string | null;
  onDismissNotice?: () => void;
  onClearInitialError?: () => void;
  onContinueAsGuest: () => void;
  onAuthSuccess: (user: UserProfile) => void;
}

export const WelcomeEntryScreen: React.FC<WelcomeEntryScreenProps> = ({
  guestSummary,
  pendingInviteCode,
  currencySymbol,
  initialMode,
  initialError,
  noticeMessage,
  onDismissNotice,
  onClearInitialError,
  onContinueAsGuest,
  onAuthSuccess,
}) => {
  const [mode, setMode] = useState<AuthMode>(initialMode ?? 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [loading, setLoading] = useState(false);
  const [providersLoading, setProvidersLoading] = useState(true);
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleRedirecting, setGoogleRedirecting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialError || null);

  const isBusy = loading || googleRedirecting;

  useEffect(() => {
    if (initialMode) {
      setMode(initialMode);
    }
  }, [initialMode]);

  useEffect(() => {
    if (initialError) {
      setErrorMsg(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    let mounted = true;
    api
      .getAuthProviders()
      .then((res) => {
        if (mounted) {
          setGoogleEnabled(Boolean(res.googleEnabled));
        }
      })
      .catch(() => {
        // Default cleanly to unconfigured Google state when provider check fails
      })
      .finally(() => {
        if (mounted) {
          setProvidersLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleModeToggle = (nextMode: AuthMode) => {
    if (isBusy) return;
    setMode(nextMode);
    setErrorMsg(null);
    onClearInitialError?.();
  };

  const handleGoogleRedirectStart = () => {
    setErrorMsg(null);
    onClearInitialError?.();
    setGoogleRedirecting(true);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBusy) return;

    const validationError = validateEmailAuthInput({
      mode,
      email,
      password,
      displayName,
    });
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setErrorMsg(null);
    onClearInitialError?.();
    setLoading(true);

    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim();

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
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#18181B] flex flex-col">
      {/* Top Minimal Header */}
      <header className="w-full bg-white border-b border-[#E5E0D8] px-6 py-4 flex items-center">
        <span className="font-display text-lg font-semibold tracking-tight text-[#18181B]">
          FinTrack
        </span>
      </header>

      {/* Optional Top Notice Banner */}
      {noticeMessage && (
        <div
          role="alert"
          className="bg-[#FEE2E2] border-b border-[#B91C1C]/30 text-[#B91C1C] px-6 py-2.5 text-xs flex items-center justify-between gap-4"
        >
          <span>{noticeMessage}</span>
          {onDismissNotice && (
            <button
              type="button"
              onClick={onDismissNotice}
              className="font-medium underline hover:no-underline cursor-pointer shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Main Split-Card Workspace */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 flex">
        <div className="w-full grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
          {/* Left Card — Guest Mode */}
          <section
            aria-labelledby="welcome-guest-heading"
            className="bg-white border border-[#E5E0D8] rounded-xl px-6 py-10 sm:px-10 sm:py-14 lg:px-14 lg:py-16 flex flex-col items-center justify-center"
          >
            <div className="w-full max-w-sm">
              <div className="inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.08em] text-[#57534E]">
                <HardDrive className="w-3.5 h-3.5 text-[#57534E] shrink-0" aria-hidden="true" />
                <span>LOCAL SESSION</span>
              </div>

              <h1
                id="welcome-guest-heading"
                className="font-display text-3xl sm:text-[34px] font-semibold tracking-tight text-[#18181B] mt-3 leading-tight"
              >
                Guest Mode
              </h1>

              <p className="text-sm text-[#57534E] leading-relaxed mt-3">
                Your data is saved locally in this browser. Sign in or create an account to back up
                and sync your ledger.
              </p>

              <ul className="mt-7 space-y-3 text-sm text-[#18181B]">
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#57534E] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Immediate access — no account required</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#57534E] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Data saved 100% locally on your browser</span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Check className="w-4 h-4 text-[#57534E] shrink-0 mt-0.5" aria-hidden="true" />
                  <span>Back up or sync to the cloud anytime later</span>
                </li>
              </ul>

              {guestSummary.isStorageDegraded && (
                <div
                  role="status"
                  className="mt-6 rounded-lg bg-[#FEF3C7]/60 border border-[#B45309]/30 p-3 text-xs text-[#92400E] flex items-start gap-2 leading-relaxed"
                >
                  <AlertTriangle
                    className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]"
                    aria-hidden="true"
                  />
                  <span>
                    Browser local storage is blocked — records will exist only for this tab session
                    and will not survive reload.
                  </span>
                </div>
              )}

              <button
                type="button"
                disabled={isBusy}
                onClick={onContinueAsGuest}
                className="mt-7 w-full py-3 px-4 rounded-lg bg-[#0F5338] hover:bg-[#0A3D28] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>Continue in Guest Mode</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>

              <p className="mt-3 text-center text-xs text-[#78716C]">
                Your ledger remains confidential on this device.
              </p>
            </div>
          </section>

          {/* Right Card — Sign In / Create Account */}
          <section
            aria-labelledby="welcome-auth-heading"
            className="bg-white border border-[#E5E0D8] rounded-xl px-6 py-10 sm:px-10 sm:py-14 lg:px-14 lg:py-16 flex flex-col items-center justify-center"
          >
            <div className="w-full max-w-sm">
              <h2
                id="welcome-auth-heading"
                className="font-display text-3xl sm:text-[34px] font-semibold tracking-tight text-[#18181B] leading-tight"
              >
                {mode === 'signin' ? 'Sign In' : 'Create Account'}
              </h2>

              <p className="mt-3 text-sm text-[#57534E] leading-relaxed">
                {mode === 'signin'
                  ? 'Access your account to sync your ledger and portfolio across devices.'
                  : 'Create an account to back up and sync your ledger. New accounts require administrator approval.'}
              </p>

              {pendingInviteCode && (
                <div className="mt-5 rounded-lg bg-[#F3F0EA] border border-[#E5E0D8] p-3 text-xs text-[#18181B] leading-relaxed">
                  Family invitation detected:{' '}
                  <span className="font-mono font-semibold text-[#0F5338]">
                    {pendingInviteCode}
                  </span>{' '}
                  — sign in or create an account to join this Family workspace.
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-5 rounded-lg bg-[#FEE2E2] border border-[#B91C1C]/30 text-[#B91C1C] p-3 text-xs leading-relaxed"
                >
                  {errorMsg}
                </div>
              )}

              <div className="mt-6">
                <GoogleAuthButton
                  mode={mode}
                  googleEnabled={googleEnabled}
                  providersLoading={providersLoading}
                  disabled={isBusy}
                  redirecting={googleRedirecting}
                  inviteCode={pendingInviteCode}
                  currencySymbol={currencySymbol}
                  variant="rounded"
                  onRedirectStart={handleGoogleRedirectStart}
                />
              </div>

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                {mode === 'signup' && (
                  <div>
                    <label
                      htmlFor="welcome-display-name"
                      className="block text-xs font-medium text-[#18181B] mb-1.5"
                    >
                      Full Name
                    </label>
                    <input
                      id="welcome-display-name"
                      type="text"
                      required
                      autoComplete="name"
                      maxLength={VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH}
                      disabled={isBusy}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Clara Beaumont"
                      className="w-full px-3.5 py-2.5 bg-white border border-[#E5E0D8] rounded-lg text-sm text-[#18181B] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#0F5338] disabled:opacity-50"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="welcome-email"
                    className="block text-xs font-medium text-[#18181B] mb-1.5"
                  >
                    Email Address
                  </label>
                  <input
                    id="welcome-email"
                    type="email"
                    required
                    autoComplete="email"
                    maxLength={VALIDATION_LIMITS.EMAIL_MAX_LENGTH}
                    disabled={isBusy}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full px-3.5 py-2.5 bg-white border border-[#E5E0D8] rounded-lg text-sm text-[#18181B] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#0F5338] disabled:opacity-50"
                  />
                </div>

                <div>
                  <label
                    htmlFor="welcome-password"
                    className="block text-xs font-medium text-[#18181B] mb-1.5"
                  >
                    Password
                  </label>
                  <input
                    id="welcome-password"
                    type="password"
                    required
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    minLength={mode === 'signup' ? VALIDATION_LIMITS.PASSWORD_MIN_LENGTH : 1}
                    maxLength={VALIDATION_LIMITS.PASSWORD_MAX_LENGTH}
                    disabled={isBusy}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={mode === 'signup' ? 'Minimum 8 characters' : '••••••••'}
                    className="w-full px-3.5 py-2.5 bg-white border border-[#E5E0D8] rounded-lg text-sm text-[#18181B] placeholder:text-[#A8A29E] focus:outline-none focus:border-[#0F5338] disabled:opacity-50"
                  />
                </div>

                <button
                  type="submit"
                  disabled={isBusy}
                  className="w-full py-3 px-4 rounded-lg bg-[#0F5338] hover:bg-[#0A3D28] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? (
                    <span>{mode === 'signin' ? 'Signing In...' : 'Creating Account...'}</span>
                  ) : (
                    <>
                      <span>{mode === 'signin' ? 'Sign In' : 'Create Account'}</span>
                      <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </>
                  )}
                </button>
              </form>

              <p className="mt-5 text-center text-xs text-[#57534E]">
                {mode === 'signin' ? (
                  <>
                    Don&apos;t have an account?
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleModeToggle('signup')}
                      className="ml-1 font-semibold text-[#0F5338] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      Create Account
                    </button>
                  </>
                ) : (
                  <>
                    Already have an account?
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleModeToggle('signin')}
                      className="ml-1 font-semibold text-[#0F5338] hover:underline cursor-pointer disabled:opacity-50"
                    >
                      Sign In
                    </button>
                  </>
                )}
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
