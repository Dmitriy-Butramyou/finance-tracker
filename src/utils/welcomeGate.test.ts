import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTH_ERROR_MESSAGES,
  buildGoogleAuthUrl,
  getAuthErrorMessage,
  parseOAuthReturnParams,
  resolveAppEntryGate,
  validateEmailAuthInput,
} from './welcomeGate.ts';
import { VALIDATION_LIMITS, type ApprovalStatus } from '../types/finance.ts';

test('resolveAppEntryGate always returns loading while authReady is false', () => {
  const statuses: Array<ApprovalStatus | null> = [null, 'approved', 'pending', 'rejected'];
  for (const userStatus of statuses) {
    for (const hasGuestData of [false, true]) {
      for (const guestModeEntered of [false, true]) {
        assert.equal(
          resolveAppEntryGate({
            authReady: false,
            userStatus,
            hasGuestData,
            guestModeEntered,
          }),
          'loading'
        );
      }
    }
  }
});

test('resolveAppEntryGate routes approved users directly to workspace regardless of guest flags', () => {
  for (const hasGuestData of [false, true]) {
    for (const guestModeEntered of [false, true]) {
      assert.equal(
        resolveAppEntryGate({
          authReady: true,
          userStatus: 'approved',
          hasGuestData,
          guestModeEntered,
        }),
        'workspace'
      );
    }
  }
});

test('resolveAppEntryGate routes pending and rejected users to approval_gate regardless of guest flags', () => {
  for (const userStatus of ['pending', 'rejected'] as const) {
    for (const hasGuestData of [false, true]) {
      for (const guestModeEntered of [false, true]) {
        assert.equal(
          resolveAppEntryGate({
            authReady: true,
            userStatus,
            hasGuestData,
            guestModeEntered,
          }),
          'approval_gate'
        );
      }
    }
  }
});

test('resolveAppEntryGate shows welcome only for first-time unauthenticated visitors with no guest data', () => {
  assert.equal(
    resolveAppEntryGate({
      authReady: true,
      userStatus: null,
      hasGuestData: false,
      guestModeEntered: false,
    }),
    'welcome'
  );
});

test('resolveAppEntryGate bypasses welcome for returning guests and post-click guest sessions', () => {
  assert.equal(
    resolveAppEntryGate({
      authReady: true,
      userStatus: null,
      hasGuestData: true,
      guestModeEntered: false,
    }),
    'workspace'
  );

  assert.equal(
    resolveAppEntryGate({
      authReady: true,
      userStatus: null,
      hasGuestData: false,
      guestModeEntered: true,
    }),
    'workspace'
  );

  assert.equal(
    resolveAppEntryGate({
      authReady: true,
      userStatus: null,
      hasGuestData: true,
      guestModeEntered: true,
    }),
    'workspace'
  );
});

test('validateEmailAuthInput rejects empty, malformed, and oversized emails in both modes', () => {
  const suffix = '@domain.eu';
  const maxValidEmail = `${'a'.repeat(VALIDATION_LIMITS.EMAIL_MAX_LENGTH - suffix.length)}${suffix}`;
  const tooLongEmail = `${'a'.repeat(VALIDATION_LIMITS.EMAIL_MAX_LENGTH - suffix.length + 1)}${suffix}`;
  assert.equal(maxValidEmail.length, VALIDATION_LIMITS.EMAIL_MAX_LENGTH);

  const invalidEmails = [
    '',
    '   ',
    'plainaddress',
    'missing-domain@',
    '@missing-local.eu',
    'no-tld@localhost',
    'space in@domain.eu',
    'double@@domain.eu',
    tooLongEmail,
  ];

  for (const mode of ['signin', 'signup'] as const) {
    for (const email of invalidEmails) {
      assert.equal(
        validateEmailAuthInput({
          mode,
          email,
          password: 'password123',
          displayName: 'Clara Beaumont',
        }),
        'Please enter a valid email address.'
      );
    }

    assert.equal(
      validateEmailAuthInput({
        mode,
        email: `  ${maxValidEmail}  `,
        password: 'password123',
        displayName: 'Clara Beaumont',
      }),
      null
    );
  }
});

test('validateEmailAuthInput enforces displayName and password bounds in signup mode', () => {
  // Missing or whitespace-only display name
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'password123',
      displayName: '',
    }),
    'Please provide your full name (1–100 characters).'
  );
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'password123',
      displayName: '    ',
    }),
    'Please provide your full name (1–100 characters).'
  );

  // Oversized display name (>100 chars)
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'password123',
      displayName: 'a'.repeat(VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH + 1),
    }),
    'Please provide your full name (1–100 characters).'
  );

  // Valid boundary display names (1 and 100 chars)
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'a'.repeat(VALIDATION_LIMITS.PASSWORD_MIN_LENGTH),
      displayName: 'C',
    }),
    null
  );
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'a'.repeat(VALIDATION_LIMITS.PASSWORD_MAX_LENGTH),
      displayName: 'a'.repeat(VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH),
    }),
    null
  );

  // Password too short (<8) or too long (>128)
  const expectedPasswordError = `Password must be between ${VALIDATION_LIMITS.PASSWORD_MIN_LENGTH} and ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`;
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: '',
      displayName: 'Clara Beaumont',
    }),
    expectedPasswordError
  );
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'a'.repeat(VALIDATION_LIMITS.PASSWORD_MIN_LENGTH - 1),
      displayName: 'Clara Beaumont',
    }),
    expectedPasswordError
  );
  assert.equal(
    validateEmailAuthInput({
      mode: 'signup',
      email: 'clara@domain.eu',
      password: 'a'.repeat(VALIDATION_LIMITS.PASSWORD_MAX_LENGTH + 1),
      displayName: 'Clara Beaumont',
    }),
    expectedPasswordError
  );
});

test('validateEmailAuthInput validates password bounds without requiring displayName in signin mode', () => {
  // Empty password rejected
  assert.equal(
    validateEmailAuthInput({
      mode: 'signin',
      email: 'clara@domain.eu',
      password: '',
      displayName: '',
    }),
    'Please enter your password.'
  );

  // Oversized password rejected
  assert.equal(
    validateEmailAuthInput({
      mode: 'signin',
      email: 'clara@domain.eu',
      password: 'a'.repeat(VALIDATION_LIMITS.PASSWORD_MAX_LENGTH + 1),
      displayName: '',
    }),
    `Password cannot exceed ${VALIDATION_LIMITS.PASSWORD_MAX_LENGTH} characters.`
  );

  // Non-empty passwords (1 char up to 128 chars) accepted without displayName
  assert.equal(
    validateEmailAuthInput({
      mode: 'signin',
      email: 'clara@domain.eu',
      password: 'x',
      displayName: '',
    }),
    null
  );
  assert.equal(
    validateEmailAuthInput({
      mode: 'signin',
      email: 'clara@domain.eu',
      password: 'a'.repeat(VALIDATION_LIMITS.PASSWORD_MAX_LENGTH),
      displayName: '',
    }),
    null
  );
});

test('getAuthErrorMessage returns exact friendly copy for all 8 OAuth error codes and fallback for unknown codes', () => {
  const expected: Record<string, string> = {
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

  assert.deepEqual(Object.keys(AUTH_ERROR_MESSAGES).sort(), Object.keys(expected).sort());

  for (const [code, message] of Object.entries(expected)) {
    assert.equal(getAuthErrorMessage(code), message);
  }

  assert.equal(getAuthErrorMessage('unknown_code'), 'Authentication failed. Please try again.');
  assert.equal(getAuthErrorMessage(''), 'Authentication failed. Please try again.');
  assert.equal(getAuthErrorMessage('toString'), 'Authentication failed. Please try again.');
  assert.equal(getAuthErrorMessage('__proto__'), 'Authentication failed. Please try again.');
});

test('buildGoogleAuthUrl builds encoded mode, invite, and currency query params and omits blank values', () => {
  assert.equal(buildGoogleAuthUrl({ mode: 'signin' }), '/api/auth/google?mode=signin');
  assert.equal(buildGoogleAuthUrl({ mode: 'signup' }), '/api/auth/google?mode=signup');

  assert.equal(
    buildGoogleAuthUrl({
      mode: 'signup',
      inviteCode: 'FAM12345',
      currencySymbol: '$',
    }),
    '/api/auth/google?mode=signup&invite=FAM12345&currency=%24'
  );

  assert.equal(
    buildGoogleAuthUrl({
      mode: 'signin',
      inviteCode: '  FAM_99  ',
      currencySymbol: ' € ',
    }),
    '/api/auth/google?mode=signin&invite=FAM_99&currency=%E2%82%AC'
  );

  assert.equal(
    buildGoogleAuthUrl({
      mode: 'signup',
      inviteCode: '   ',
      currencySymbol: '',
    }),
    '/api/auth/google?mode=signup'
  );

  assert.equal(
    buildGoogleAuthUrl({
      mode: 'signin',
      inviteCode: null,
      currencySymbol: undefined,
    }),
    '/api/auth/google?mode=signin'
  );
});

test('parseOAuthReturnParams extracts auth_error and auth_mode while preserving invite and other query params', () => {
  assert.deepEqual(parseOAuthReturnParams(''), {
    errorCode: null,
    errorMessage: null,
    authMode: 'signin',
    cleanedSearch: '',
  });

  assert.deepEqual(parseOAuthReturnParams('?invite=FAM12345&ref=welcome'), {
    errorCode: null,
    errorMessage: null,
    authMode: 'signin',
    cleanedSearch: '?invite=FAM12345&ref=welcome',
  });

  assert.deepEqual(
    parseOAuthReturnParams('?auth_error=google_access_denied&auth_mode=signup'),
    {
      errorCode: 'google_access_denied',
      errorMessage: AUTH_ERROR_MESSAGES.google_access_denied,
      authMode: 'signup',
      cleanedSearch: '',
    }
  );

  assert.deepEqual(
    parseOAuthReturnParams(
      '?invite=FAM12345&auth_error=google_account_conflict&auth_mode=signin&utm=test'
    ),
    {
      errorCode: 'google_account_conflict',
      errorMessage: AUTH_ERROR_MESSAGES.google_account_conflict,
      authMode: 'signin',
      cleanedSearch: '?invite=FAM12345&utm=test',
    }
  );

  // Invalid or missing auth_mode defaults safely to 'signin'
  assert.deepEqual(
    parseOAuthReturnParams('?auth_error=invalid_oauth_state&auth_mode=admin&invite=CODE1'),
    {
      errorCode: 'invalid_oauth_state',
      errorMessage: AUTH_ERROR_MESSAGES.invalid_oauth_state,
      authMode: 'signin',
      cleanedSearch: '?invite=CODE1',
    }
  );

  // Unknown error code maps to fallback copy while still cleaning query params
  assert.deepEqual(parseOAuthReturnParams('?auth_error=unexpected_err&auth_mode=SIGNUP'), {
    errorCode: 'unexpected_err',
    errorMessage: 'Authentication failed. Please try again.',
    authMode: 'signup',
    cleanedSearch: '',
  });
});
