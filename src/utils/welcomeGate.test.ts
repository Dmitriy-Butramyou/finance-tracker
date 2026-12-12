import assert from 'node:assert/strict';
import test from 'node:test';
import {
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
