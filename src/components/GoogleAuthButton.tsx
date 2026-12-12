import React, { useId } from 'react';
import type { AuthMode } from '../types/finance';
import { buildGoogleAuthUrl } from '../utils/welcomeGate';

export interface GoogleAuthButtonProps {
  mode: AuthMode;
  googleEnabled: boolean;
  providersLoading: boolean;
  disabled?: boolean;
  redirecting?: boolean;
  inviteCode?: string | null;
  currencySymbol?: string | null;
  variant?: 'rounded' | 'editorial';
  onRedirectStart?: () => void;
}

export const GoogleAuthButton: React.FC<GoogleAuthButtonProps> = ({
  mode,
  googleEnabled,
  providersLoading,
  disabled = false,
  redirecting = false,
  inviteCode,
  currencySymbol,
  variant = 'editorial',
  onRedirectStart,
}) => {
  const unconfiguredNoteId = useId();
  const isUnconfigured = !providersLoading && !googleEnabled;
  const isDisabled = providersLoading || !googleEnabled || disabled || redirecting;

  const label = redirecting
    ? 'Redirecting to Google...'
    : mode === 'signup'
    ? 'Sign up with Google'
    : 'Sign in with Google';

  const radiusClass = variant === 'rounded' ? 'rounded-lg' : '';

  let stateClass: string;
  if (providersLoading) {
    stateClass =
      'bg-white border border-[#E5E0D8] text-[#57534E] opacity-60 cursor-wait';
  } else if (isUnconfigured) {
    stateClass =
      'bg-[#FAF8F5] border border-[#E5E0D8] text-[#57534E] opacity-75 cursor-not-allowed';
  } else {
    stateClass =
      'bg-white border border-[#E5E0D8] hover:bg-[#FAF8F5] text-[#18181B] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  }

  const handleClick = () => {
    if (isDisabled) return;
    onRedirectStart?.();
    window.location.href = buildGoogleAuthUrl({
      mode,
      inviteCode,
      currencySymbol,
    });
  };

  return (
    <div>
      <button
        type="button"
        onClick={handleClick}
        disabled={isDisabled}
        aria-busy={providersLoading || redirecting || undefined}
        aria-describedby={isUnconfigured ? unconfiguredNoteId : undefined}
        className={`w-full py-2.5 px-4 text-sm font-medium inline-flex items-center justify-center gap-3 transition-colors ${radiusClass} ${stateClass}`.trim()}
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
        <span>{label}</span>
      </button>

      {isUnconfigured && (
        <p
          id={unconfiguredNoteId}
          className="mt-2 text-center text-xs text-[#57534E] leading-relaxed"
        >
          Google Sign-In is not configured on this server yet.
        </p>
      )}

      <div className="relative flex py-1 items-center my-5">
        <div className="flex-grow border-t border-[#E5E0D8]" />
        <span className="flex-shrink mx-3 text-xs text-[#78716C]">or continue with email</span>
        <div className="flex-grow border-t border-[#E5E0D8]" />
      </div>
    </div>
  );
};
