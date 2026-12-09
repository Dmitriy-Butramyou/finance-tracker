/**
 * Security Rules Specification & Adversarial Payload Suite
 * Documents all 16 adversarial payloads defined in security_spec.md that must be denied.
 */

export interface SecurityRuleTestCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expectedResult: 'PERMISSION_DENIED';
}

export const SECURITY_RULE_TESTS: SecurityRuleTestCase[] = [
  {
    id: 1,
    name: 'Self-Approval Escalation on Signup',
    collection: '/users/attacker_1',
    operation: 'create',
    auth: { uid: 'attacker_1', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_1',
      email: 'attacker@example.com',
      displayName: 'Attacker',
      role: 'admin',
      status: 'approved',
      familyId: '',
      createdAt: '2026-12-03T09:00:00.000Z',
      updatedAt: '2026-12-03T09:00:00.000Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified Admin Email Spoof',
    collection: '/users',
    operation: 'list',
    // Even if email matches the salted admin SHA-256 digest, email_verified: false must be denied.
    auth: { uid: 'spoof_admin', email: 'admin@example.com', email_verified: false },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Pending User Financial Write',
    collection: '/accounts/acc_1',
    operation: 'create',
    auth: { uid: 'pending_user', email: 'pending@example.com', email_verified: true },
    payload: {
      id: 'acc_1',
      name: 'Vault',
      category: 'bank',
      scope: 'personal',
      ownerId: 'pending_user',
      familyId: '',
      balance: 1000,
      createdAt: '2026-12-03T09:00:00.000Z',
      updatedAt: '2026-12-03T09:00:00.000Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII Blanket Read on Another User Profile',
    collection: '/users/user_b',
    operation: 'get',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Family Member Snooping on Private Personal Account',
    collection: '/accounts/personal_acc_a',
    operation: 'get',
    auth: { uid: 'user_b', email: 'b@example.com', email_verified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Cross-Family Account Mutation',
    collection: '/accounts/family_acc_12345',
    operation: 'update',
    auth: { uid: 'user_c', email: 'c@example.com', email_verified: true },
    payload: { balance: 0 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Shadow Field Injection on Account Update',
    collection: '/accounts/acc_1',
    operation: 'update',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { balance: 500, isVerified: true },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Value Poisoning on Account Balance',
    collection: '/accounts/acc_1',
    operation: 'update',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { balance: 'ONE_MILLION_EUR' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immortal Field Mutation (createdAt / ownerId)',
    collection: '/entries/ent_1',
    operation: 'update',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { createdAt: '1999-01-01T00:00:00.000Z', ownerId: 'someone_else' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Negative or Zero Entry Amount',
    collection: '/entries/ent_neg',
    operation: 'create',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { amount: -50 },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Unbounded Array Injection on Family',
    collection: '/families/FAM12345',
    operation: 'update',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: {
      memberIds: Array.from({ length: 25 }, (_, i) => `uid_${i}`),
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'ID Poisoning Attack',
    collection: '/accounts/invalid$id!with*chars',
    operation: 'create',
    auth: { uid: 'user_a', email: 'a@example.com', email_verified: true },
    payload: { id: 'invalid$id!with*chars' },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 13,
    name: 'Signup Email Spoofing',
    collection: '/users/attacker_2',
    operation: 'create',
    auth: { uid: 'attacker_2', email: 'attacker@evil.com', email_verified: true },
    payload: {
      uid: 'attacker_2',
      email: 'trusted@family.eu',
      displayName: 'Trusted Relative',
      role: 'user',
      status: 'pending',
      familyId: '',
      createdAt: '2026-12-03T09:00:00.000Z',
      updatedAt: '2026-12-03T09:00:00.000Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 14,
    name: 'Unverified Family Self-Assignment on User Profile',
    collection: '/users/attacker_3',
    operation: 'update',
    auth: { uid: 'attacker_3', email: 'attacker3@example.com', email_verified: true },
    payload: {
      familyId: 'FAM12345',
      updatedAt: '2026-12-03T09:05:00.000Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 15,
    name: 'Family Membership Takeover / Evicting Existing Members',
    collection: '/families/FAM12345',
    operation: 'update',
    auth: { uid: 'attacker_3', email: 'attacker3@example.com', email_verified: true },
    payload: {
      memberIds: ['attacker_3'],
      memberNames: ['Attacker'],
      updatedAt: '2026-12-03T09:05:00.000Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
  {
    id: 16,
    name: 'Family Member Mutating Shared Personal Account',
    collection: '/accounts/shared_personal_acc_a',
    operation: 'update',
    auth: { uid: 'user_b', email: 'b@example.com', email_verified: true },
    payload: {
      balance: 0,
      updatedAt: '2026-12-03T09:05:00.000Z',
    },
    expectedResult: 'PERMISSION_DENIED',
  },
];

// Backward-compatible alias
export const DIRTY_DOZEN_TESTS = SECURITY_RULE_TESTS;
