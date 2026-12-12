import { VALIDATION_LIMITS, type ApprovalStatus, type AuthMode } from '../types/finance.ts';

export type AppEntryGate = 'loading' | 'approval_gate' | 'welcome' | 'workspace';

export interface EntryGateInput {
  authReady: boolean;
  userStatus: ApprovalStatus | null;
  hasGuestData: boolean;
  guestModeEntered: boolean;
}

/**
 * Pure deterministic resolver for the top-level screen rendered by App.tsx.
 * - Loading always wins until initial /api/auth/me bootstrap finishes (prevents welcome flash).
 * - Authenticated users never see the welcome screen ('approved' -> workspace, else approval_gate).
 * - Unauthenticated users with no local guest data who have not yet entered Guest Mode see 'welcome'.
 * - Returning guests with local data or guests who clicked "Continue in Guest Mode" enter 'workspace'.
 */
export function resolveAppEntryGate(input: EntryGateInput): AppEntryGate {
  if (!input.authReady) {
    return 'loading';
  }
  if (input.userStatus !== null) {
    return input.userStatus === 'approved' ? 'workspace' : 'approval_gate';
  }
  if (!input.hasGuestData && !input.guestModeEntered) {
    return 'welcome';
  }
  return 'workspace';
}

export interface EmailAuthValidationInput {
  mode: AuthMode;
  email: string;
  password: string;
  displayName: string;
}

/**
 * Validates email/password auth fields against VALIDATION_LIMITS.
 * Returns a user-facing error message or null when valid.
 */
export function validateEmailAuthInput(input: EmailAuthValidationInput): string | null {
  const trimmedEmail = input.email.trim();
  const trimmedName = input.displayName.trim();

  if (
    !trimmedEmail ||
    trimmedEmail.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH ||
    !VALIDATION_LIMITS.EMAIL_PATTERN.test(trimmedEmail)
  ) {
    return 'Please enter a valid email address.';
  }

  if (input.mode === 'signup') {
    if (
      !trimmedName ||
      trimmedName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH
    ) {
      return 'Please provide your full name (1–100 characters).';
    }
    if (
      input.password.length < VALIDATION_LIMITS.PASSWORD_MIN_LENGTH ||
      input.password.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH
    ) {
      return `Password must be between ${VALIDATION_LIMITS.PASSWORD_MIN_LENGTH} and ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`;
    }
  } else {
    if (input.password.length < 1) {
      return 'Please enter your password.';
    }
    if (input.password.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH) {
      return `Password cannot exceed ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`;
    }
  }

  return null;
}

export const AUTH_ERROR_MESSAGES: Record<string, string> = {
  google_not_configured: 'Google Sign-In is not enabled on this server yet.',
  google_access_denied: 'Google Sign-In was cancelled. You can try again or use email and password.',
  invalid_oauth_state: 'Google Sign-In session expired or was invalid. Please try again.',
  google_token_exchange_failed: 'Could not complete Google Sign-In. Please try again.',
  google_missing_token: 'Google Sign-In did not return an access token.',
  google_userinfo_failed: 'Could not verify your Google profile. Please try again.',
  google_unverified_email: 'Your Google account email must be verified to sign in.',
  google_account_conflict:
    'This email is already linked to a different Google account. Sign in with your email and password or contact the administrator.',
};

export function getAuthErrorMessage(code: string): string {
  if (Object.prototype.hasOwnProperty.call(AUTH_ERROR_MESSAGES, code)) {
    return AUTH_ERROR_MESSAGES[code];
  }
  return 'Authentication failed. Please try again.';
}

export function buildGoogleAuthUrl(params: {
  mode: AuthMode;
  inviteCode?: string | null;
  currencySymbol?: string | null;
}): string {
  const search = new URLSearchParams();
  search.set('mode', params.mode === 'signup' ? 'signup' : 'signin');

  const trimmedInvite = params.inviteCode?.trim();
  if (trimmedInvite) {
    search.set('invite', trimmedInvite);
  }

  const trimmedCurrency = params.currencySymbol?.trim();
  if (trimmedCurrency) {
    search.set('currency', trimmedCurrency);
  }

  return `/api/auth/google?${search.toString()}`;
}

export interface OAuthReturnParams {
  errorCode: string | null;
  errorMessage: string | null;
  authMode: AuthMode;
  cleanedSearch: string;
}

/**
 * Extracts `auth_error` and `auth_mode` ('signin' | 'signup', defaulting to 'signin'),
 * strips ONLY `auth_error` and `auth_mode` (preserving `invite` and any other query params),
 * and returns `cleanedSearch` (e.g., `?invite=ABCD1234` or `""`).
 */
export function parseOAuthReturnParams(search: string): OAuthReturnParams {
  const params = new URLSearchParams(search);
  const rawError = params.get('auth_error')?.trim() || null;
  const rawMode = params.get('auth_mode')?.trim().toLowerCase() || null;
  const authMode: AuthMode = rawMode === 'signup' ? 'signup' : 'signin';

  params.delete('auth_error');
  params.delete('auth_mode');

  const next = params.toString();
  return {
    errorCode: rawError,
    errorMessage: rawError ? getAuthErrorMessage(rawError) : null,
    authMode,
    cleanedSearch: next ? `?${next}` : '',
  };
}
