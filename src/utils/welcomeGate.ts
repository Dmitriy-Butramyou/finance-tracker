import { VALIDATION_LIMITS, type ApprovalStatus } from '../types/finance.ts';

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
  mode: 'signin' | 'signup';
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
