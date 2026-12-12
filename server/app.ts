import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  clearOAuthStateCookie,
  clearSessionCookie,
  createSession,
  deleteSessionByRawToken,
  generateInviteCode,
  generatePkcePair,
  generateServerId,
  getAuthenticatedUser,
  getGoogleOAuthCredentials,
  getPublicAppUrl,
  hashPassword,
  isGoogleOAuthConfigured,
  mapUserRow,
  OAUTH_STATE_COOKIE_NAME,
  parseCookies,
  rotateUserSessions,
  safeEqualStrings,
  SESSION_COOKIE_NAME,
  setOAuthStateCookie,
  setSessionCookie,
  shouldBootstrapAdmin,
  verifyPassword,
  type UserRow,
} from './auth.js';
import { withTransaction, type DbClient, type DbPool } from './db.js';
import {
  DEFAULT_CURRENCY_SYMBOL,
  VALIDATION_LIMITS,
  type AccountCategory,
  type ApprovalStatus,
  type EntryType,
  type FamilyWorkspace,
  type FinanceAccount,
  type GuestSyncResponse,
  type LedgerEntry,
  type UserProfile,
  type UserRole,
  type WorkspaceScope,
} from '../src/types/finance.js';

interface AuthenticatedRequest extends Request {
  authUser?: UserRow;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface AccountQueryRow {
  id: string;
  name: string;
  category: AccountCategory;
  scope: WorkspaceScope;
  owner_id: string;
  owner_name: string;
  family_id: string | null;
  balance_cents: string | number;
  visible_to_family: boolean;
  shared_family_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface EntryQueryRow {
  id: string;
  account_id: string;
  account_name: string;
  scope: WorkspaceScope;
  owner_id: string;
  family_id: string | null;
  type: EntryType;
  amount_cents: string | number;
  entry_date: string;
  note: string;
  is_transfer: boolean;
  transfer_group_id: string | null;
  counterparty_account_id: string | null;
  counterparty_account_name: string;
  live_counterparty_name: string | null;
  created_by_uid: string | null;
  created_by_name: string;
  visible_to_family: boolean;
  shared_family_id: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function toIso(val: Date | string): string {
  return val instanceof Date ? val.toISOString() : String(val);
}

function centsToAmount(cents: string | number): number {
  return Math.round(Number(cents)) / 100;
}

function amountToCents(amount: unknown, allowZero = false, allowNegative = false): number {
  const num = typeof amount === 'number' ? amount : Number(amount);
  if (!Number.isFinite(num)) {
    throw new HttpError(400, 'Please provide a valid amount.');
  }
  if (!allowNegative && num < 0) {
    throw new HttpError(400, 'Amount must be positive.');
  }
  if (!allowZero && num === 0) {
    throw new HttpError(400, 'Amount must be greater than 0.');
  }
  if (Math.abs(num) > VALIDATION_LIMITS.MAX_AMOUNT) {
    throw new HttpError(400, 'Amount exceeds the permitted limit.');
  }
  return Math.round(num * 100);
}

function entrySignedCents(type: EntryType, amountCents: number): number {
  const abs = Math.abs(Math.round(amountCents));
  return type === 'deposit' || type === 'transfer_in' ? abs : -abs;
}

function mapAccountRow(row: AccountQueryRow): FinanceAccount {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    scope: row.scope,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    familyId: row.family_id || '',
    balance: centsToAmount(row.balance_cents),
    visibleToFamily: Boolean(row.visible_to_family),
    sharedFamilyId: row.shared_family_id || '',
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapEntryRow(row: EntryQueryRow): LedgerEntry {
  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    scope: row.scope,
    ownerId: row.owner_id,
    familyId: row.family_id || '',
    type: row.type,
    amount: centsToAmount(row.amount_cents),
    date: row.entry_date,
    note: row.note,
    isTransfer: Boolean(row.is_transfer),
    transferGroupId: row.transfer_group_id || '',
    counterpartyAccountId: row.counterparty_account_id || '',
    counterpartyAccountName: row.live_counterparty_name || row.counterparty_account_name || '',
    createdByUid: row.created_by_uid || '',
    createdByName: row.created_by_name,
    visibleToFamily: Boolean(row.visible_to_family),
    sharedFamilyId: row.shared_family_id || '',
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function todayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

function validateCategory(value: unknown): AccountCategory {
  if (value === 'bank' || value === 'cash' || value === 'savings') return value;
  throw new HttpError(400, 'Invalid account category.');
}

function validateScope(value: unknown): WorkspaceScope {
  if (value === 'personal' || value === 'family') return value;
  throw new HttpError(400, 'Invalid workspace scope.');
}

function validateDate(value: unknown): string {
  if (typeof value !== 'string' || !VALIDATION_LIMITS.DATE_PATTERN.test(value)) {
    throw new HttpError(400, 'Date must be formatted as YYYY-MM-DD.');
  }
  return value;
}

function validateNote(value: unknown): string {
  const note = typeof value === 'string' ? value.trim() : '';
  if (note.length > VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH) {
    throw new HttpError(
      400,
      `Note cannot exceed ${VALIDATION_LIMITS.ENTRY_NOTE_MAX_LENGTH} characters.`
    );
  }
  return note;
}

function validateCurrencySymbol(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new HttpError(
      400,
      'Currency symbol must be 1–5 valid non-numeric characters (e.g. €, $, £, CHF).'
    );
  }
  const trimmed = raw.trim();
  const codePointLen = Array.from(trimmed).length;
  if (
    codePointLen < VALIDATION_LIMITS.CURRENCY_SYMBOL_MIN_LENGTH ||
    codePointLen > VALIDATION_LIMITS.CURRENCY_SYMBOL_MAX_LENGTH ||
    !VALIDATION_LIMITS.CURRENCY_SYMBOL_PATTERN.test(trimmed)
  ) {
    throw new HttpError(
      400,
      'Currency symbol must be 1–5 valid non-numeric characters (e.g. €, $, £, CHF).'
    );
  }
  return trimmed;
}

const MIN_SYNC_TIMESTAMP_MS = Date.UTC(1970, 0, 1);
const MAX_SYNC_TIMESTAMP_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

function normalizeSyncTimestamp(value: unknown, fallbackIso: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed.length <= 64) {
      const parsed = Date.parse(trimmed);
      if (
        !Number.isNaN(parsed) &&
        parsed >= MIN_SYNC_TIMESTAMP_MS &&
        parsed <= MAX_SYNC_TIMESTAMP_MS
      ) {
        return new Date(parsed).toISOString();
      }
    }
  }
  return fallbackIso;
}

async function getVerifiedActiveFamilyId(
  db: DbPool | DbClient,
  user: UserRow
): Promise<string | null> {
  if (!user.family_id) return null;
  const res = await db.query<{ family_id: string }>(
    'SELECT family_id FROM family_members WHERE family_id = $1 AND user_id = $2',
    [user.family_id, user.uid]
  );
  return res.rows[0]?.family_id || null;
}

function canMutateAccountRow(
  account: { scope: WorkspaceScope; owner_id: string; family_id: string | null },
  userId: string,
  activeFamilyId: string | null
): boolean {
  if (account.scope === 'personal') {
    return account.owner_id === userId;
  }
  return Boolean(activeFamilyId && account.family_id === activeFamilyId);
}

const ACCOUNT_SELECT = `
  SELECT a.id, a.name, a.category, a.scope, a.owner_id,
         COALESCE(u.display_name, 'Former Member') AS owner_name,
         a.family_id, a.balance_cents, a.visible_to_family, a.shared_family_id,
         a.created_at, a.updated_at
    FROM accounts a
    LEFT JOIN users u ON u.uid = a.owner_id
`;

const ENTRY_SELECT = `
  SELECT e.id, e.account_id,
         a.name AS account_name,
         e.scope, e.owner_id, e.family_id, e.type, e.amount_cents, e.entry_date,
         e.note, e.is_transfer, e.transfer_group_id, e.counterparty_account_id,
         e.counterparty_account_name,
         ca.name AS live_counterparty_name,
         e.created_by_uid,
         COALESCE(u.display_name, 'Former Member') AS created_by_name,
         a.visible_to_family, a.shared_family_id,
         e.created_at, e.updated_at
    FROM entries e
    JOIN accounts a ON a.id = e.account_id
    LEFT JOIN users u ON u.uid = e.created_by_uid
    LEFT JOIN accounts ca ON ca.id = e.counterparty_account_id
`;

function sanitizeOAuthMode(raw: unknown): 'signin' | 'signup' {
  return raw === 'signup' ? 'signup' : 'signin';
}

function sanitizeOAuthInvite(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().toUpperCase();
  if (
    !trimmed ||
    trimmed.length > VALIDATION_LIMITS.FAMILY_ID_MAX_LENGTH ||
    !VALIDATION_LIMITS.ID_PATTERN.test(trimmed)
  ) {
    return '';
  }
  return trimmed;
}

function sanitizeOAuthCurrency(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_CURRENCY_SYMBOL;
  try {
    return validateCurrencySymbol(raw);
  } catch {
    return DEFAULT_CURRENCY_SYMBOL;
  }
}

function buildOAuthErrorRedirect(
  errorCode: string,
  opts: { mode?: 'signin' | 'signup'; invite?: string } = {}
): string {
  const params = new URLSearchParams({ auth_error: errorCode });
  if (opts.mode === 'signup') {
    params.set('auth_mode', 'signup');
  }
  const safeInvite = sanitizeOAuthInvite(opts.invite);
  if (safeInvite) {
    params.set('invite', safeInvite);
  }
  return `/?${params.toString()}`;
}

export interface CreateAppOptions {
  staticDir?: string;
  oauthFetch?: typeof fetch;
}

export function createApp(pool: DbPool, options: CreateAppOptions = {}) {
  const app = express();
  const oauthFetch: typeof fetch = options.oauthFetch ?? globalThis.fetch;
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  // CSRF protection on state-changing API routes via custom fetch header
  // Placed before JSON body parsing so missing-CSRF requests are rejected before buffering payloads.
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      return next();
    }
    if (req.get('x-requested-with') !== 'fetch') {
      res.status(403).json({ error: 'Missing required CSRF request header.' });
      return;
    }
    next();
  });

  const defaultJsonParser = express.json({ limit: '100kb' });
  const syncJsonParser = express.json({ limit: VALIDATION_LIMITS.SYNC_MAX_PAYLOAD_BYTES });
  app.use((req, res, next) => {
    if (req.method === 'POST' && req.path === '/api/sync/guest-data') {
      syncJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });

  const asyncHandler =
    (fn: (req: AuthenticatedRequest, res: Response) => Promise<void>) =>
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      fn(req, res).catch(next);
    };

  const requireAuth = asyncHandler(async (req, _res) => {
    const user = await getAuthenticatedUser(pool, req);
    if (!user) {
      throw new HttpError(401, 'Authentication required.');
    }
    req.authUser = user;
  });

  const withAuth = (
    handler: (req: AuthenticatedRequest, res: Response) => Promise<void>,
    opts: { approved?: boolean; admin?: boolean } = {}
  ) =>
    asyncHandler(async (req, res) => {
      const user = await getAuthenticatedUser(pool, req);
      if (!user) {
        throw new HttpError(401, 'Authentication required.');
      }
      if (opts.approved && user.status !== 'approved') {
        throw new HttpError(403, 'Account is awaiting administrator approval.');
      }
      if (opts.admin && (user.status !== 'approved' || user.role !== 'admin')) {
        throw new HttpError(403, 'Administrator privileges required.');
      }
      req.authUser = user;
      await handler(req, res);
    });

  // ===========================================================================
  // HEALTH & AUTH PROVIDERS
  // ===========================================================================
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    })
  );

  app.get('/api/auth/providers', (_req, res) => {
    res.json({
      googleEnabled: isGoogleOAuthConfigured(),
    });
  });

  // ===========================================================================
  // EMAIL / PASSWORD AUTHENTICATION
  // ===========================================================================
  app.post(
    '/api/auth/register',
    asyncHandler(async (req, res) => {
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const rawName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (
        !rawEmail ||
        rawEmail.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH ||
        !VALIDATION_LIMITS.EMAIL_PATTERN.test(rawEmail)
      ) {
        throw new HttpError(400, 'Please enter a valid email address.');
      }
      if (
        password.length < VALIDATION_LIMITS.PASSWORD_MIN_LENGTH ||
        password.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH
      ) {
        throw new HttpError(400, 'Password must be between 8 and 128 characters.');
      }
      if (!rawName || rawName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH) {
        throw new HttpError(400, 'Please provide your full name (1–100 characters).');
      }

      const currencySymbol =
        req.body?.currencySymbol !== undefined
          ? validateCurrencySymbol(req.body.currencySymbol)
          : DEFAULT_CURRENCY_SYMBOL;

      const passwordHash = await hashPassword(password);
      const uid = generateServerId('usr');

      const { profile, sessionToken } = await withTransaction(pool, async (client) => {
        const existing = await client.query('SELECT 1 FROM users WHERE LOWER(email) = $1', [
          rawEmail,
        ]);
        if (existing.rowCount && existing.rowCount > 0) {
          throw new HttpError(409, 'An account with this email already exists. Switch to Sign In.');
        }

        const isAdminBootstrap = await shouldBootstrapAdmin(client);
        const role: UserRole = isAdminBootstrap ? 'admin' : 'user';
        const status: ApprovalStatus = isAdminBootstrap ? 'approved' : 'pending';

        const inserted = await client.query<UserRow>(
          `INSERT INTO users (uid, email, password_hash, display_name, role, status, currency_symbol)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [uid, rawEmail, passwordHash, rawName, role, status, currencySymbol]
        );
        const token = await createSession(client, uid);
        return { profile: mapUserRow(inserted.rows[0]), sessionToken: token };
      });

      setSessionCookie(req, res, sessionToken);
      res.status(201).json({ user: profile });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';

      if (!rawEmail || !password) {
        throw new HttpError(400, 'Email and password are required.');
      }

      const found = await pool.query<UserRow>('SELECT * FROM users WHERE LOWER(email) = $1', [
        rawEmail,
      ]);
      const user = found.rows[0];
      if (!user || !user.password_hash) {
        throw new HttpError(
          401,
          'Invalid email or password. Please check your credentials or sign in with Google.'
        );
      }

      const valid = await verifyPassword(password, user.password_hash);
      if (!valid) {
        throw new HttpError(401, 'Invalid email or password.');
      }

      const token = await createSession(pool, user.uid);
      setSessionCookie(req, res, token);
      res.json({ user: mapUserRow(user) });
    })
  );

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      const rawToken = cookies[SESSION_COOKIE_NAME];
      if (rawToken) {
        await deleteSessionByRawToken(pool, rawToken);
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/auth/me',
    asyncHandler(async (req, res) => {
      const user = await getAuthenticatedUser(pool, req);
      res.json({ user: user ? mapUserRow(user) : null });
    })
  );

  // ===========================================================================
  // GOOGLE OAUTH 2.0 (ENABLED WHEN GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET SET)
  // ===========================================================================
  app.get('/api/auth/google', (req, res) => {
    const mode = sanitizeOAuthMode(req.query.mode);
    const safeInvite = sanitizeOAuthInvite(req.query.invite);
    const safeCurrencySymbol = sanitizeOAuthCurrency(req.query.currency);

    const creds = getGoogleOAuthCredentials();
    if (!creds) {
      if (req.accepts(['html', 'json']) === 'html') {
        res.redirect(
          buildOAuthErrorRedirect('google_not_configured', { mode, invite: safeInvite })
        );
        return;
      }
      res.status(501).json({
        error: 'Google Sign-In is not configured on this server.',
      });
      return;
    }

    const nonce = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = generatePkcePair();
    const stateCookie = JSON.stringify({
      nonce,
      codeVerifier,
      invite: safeInvite,
      mode,
      currencySymbol: safeCurrencySymbol,
    });
    setOAuthStateCookie(req, res, stateCookie);

    const redirectUri = `${getPublicAppUrl(req)}/api/auth/google/callback`;
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: nonce,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  app.get(
    '/api/auth/google/callback',
    asyncHandler(async (req, res) => {
      const cookies = parseCookies(req.headers.cookie);
      const rawStateCookie = cookies[OAUTH_STATE_COOKIE_NAME];
      clearOAuthStateCookie(req, res);

      const creds = getGoogleOAuthCredentials();
      if (!creds) {
        res.redirect(buildOAuthErrorRedirect('google_not_configured'));
        return;
      }

      let parsedState: {
        nonce?: unknown;
        codeVerifier?: unknown;
        invite?: unknown;
        mode?: unknown;
        currencySymbol?: unknown;
      } | null = null;
      try {
        const rawParsed: unknown = rawStateCookie ? JSON.parse(rawStateCookie) : null;
        if (rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)) {
          parsedState = rawParsed as {
            nonce?: unknown;
            codeVerifier?: unknown;
            invite?: unknown;
            mode?: unknown;
            currencySymbol?: unknown;
          };
        }
      } catch {
        parsedState = null;
      }

      const stateNonce = typeof parsedState?.nonce === 'string' ? parsedState.nonce : '';
      const codeVerifier =
        typeof parsedState?.codeVerifier === 'string' ? parsedState.codeVerifier : '';
      const safeMode = sanitizeOAuthMode(parsedState?.mode);
      const safeInvite = sanitizeOAuthInvite(parsedState?.invite);
      const safeCurrencySymbol = sanitizeOAuthCurrency(parsedState?.currencySymbol);

      const returnedState = typeof req.query.state === 'string' ? req.query.state : '';
      const stateMatches =
        Boolean(stateNonce) &&
        Boolean(returnedState) &&
        safeEqualStrings(stateNonce, returnedState);

      if (req.query.error !== undefined) {
        if (stateMatches) {
          res.redirect(
            buildOAuthErrorRedirect('google_access_denied', {
              mode: safeMode,
              invite: safeInvite,
            })
          );
          return;
        }
        res.redirect(buildOAuthErrorRedirect('invalid_oauth_state'));
        return;
      }

      const code = typeof req.query.code === 'string' ? req.query.code : '';
      if (!code || !stateMatches || !codeVerifier) {
        res.redirect(buildOAuthErrorRedirect('invalid_oauth_state'));
        return;
      }

      const errorOpts = { mode: safeMode, invite: safeInvite };
      const redirectUri = `${getPublicAppUrl(req)}/api/auth/google/callback`;

      let tokenResp: globalThis.Response;
      try {
        tokenResp = await oauthFetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: creds.clientId,
            client_secret: creds.clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: codeVerifier,
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        res.redirect(buildOAuthErrorRedirect('google_token_exchange_failed', errorOpts));
        return;
      }

      if (!tokenResp.ok) {
        res.redirect(buildOAuthErrorRedirect('google_token_exchange_failed', errorOpts));
        return;
      }

      let tokenJson: { access_token?: unknown };
      try {
        tokenJson = (await tokenResp.json()) as { access_token?: unknown };
      } catch {
        res.redirect(buildOAuthErrorRedirect('google_token_exchange_failed', errorOpts));
        return;
      }

      if (typeof tokenJson?.access_token !== 'string' || !tokenJson.access_token.trim()) {
        res.redirect(buildOAuthErrorRedirect('google_missing_token', errorOpts));
        return;
      }

      let userInfoResp: globalThis.Response;
      try {
        userInfoResp = await oauthFetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokenJson.access_token}` },
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        res.redirect(buildOAuthErrorRedirect('google_userinfo_failed', errorOpts));
        return;
      }

      if (!userInfoResp.ok) {
        res.redirect(buildOAuthErrorRedirect('google_userinfo_failed', errorOpts));
        return;
      }

      let info: {
        sub?: unknown;
        email?: unknown;
        email_verified?: unknown;
        name?: unknown;
      };
      try {
        info = (await userInfoResp.json()) as {
          sub?: unknown;
          email?: unknown;
          email_verified?: unknown;
          name?: unknown;
        };
      } catch {
        res.redirect(buildOAuthErrorRedirect('google_userinfo_failed', errorOpts));
        return;
      }

      const googleSub = typeof info?.sub === 'string' ? info.sub.trim() : '';
      const normalizedEmail =
        typeof info?.email === 'string' ? info.email.trim().toLowerCase() : '';
      if (
        !googleSub ||
        info?.email_verified !== true ||
        !normalizedEmail ||
        normalizedEmail.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH ||
        !VALIDATION_LIMITS.EMAIL_PATTERN.test(normalizedEmail)
      ) {
        res.redirect(buildOAuthErrorRedirect('google_unverified_email', errorOpts));
        return;
      }

      const rawDisplayName =
        typeof info?.name === 'string' && info.name.trim()
          ? info.name.trim()
          : normalizedEmail.split('@')[0] || 'Account Holder';
      const displayName = rawDisplayName.slice(0, VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH);

      type OAuthTxResult =
        | { ok: true; sessionToken: string }
        | { ok: false; errorCode: 'google_account_conflict' };

      const resolveExistingUser = async (client: DbClient): Promise<OAuthTxResult | null> => {
        // Path A: Returning Google user matched by google_sub
        const bySub = await client.query<UserRow>(
          'SELECT * FROM users WHERE google_sub = $1 FOR UPDATE',
          [googleSub]
        );
        if (bySub.rows[0]) {
          const token = await createSession(client, bySub.rows[0].uid);
          return { ok: true, sessionToken: token };
        }

        // Path B: Existing email user linking (only when google_sub IS NULL)
        const byEmail = await client.query<UserRow>(
          'SELECT * FROM users WHERE LOWER(email) = $1 FOR UPDATE',
          [normalizedEmail]
        );
        if (byEmail.rows[0]) {
          const existing = byEmail.rows[0];
          if (existing.google_sub === null) {
            await client.query(
              'UPDATE users SET google_sub = $1, updated_at = NOW() WHERE uid = $2',
              [googleSub, existing.uid]
            );
            const token = await createSession(client, existing.uid);
            return { ok: true, sessionToken: token };
          }
          if (existing.google_sub !== googleSub) {
            return { ok: false, errorCode: 'google_account_conflict' };
          }
          const token = await createSession(client, existing.uid);
          return { ok: true, sessionToken: token };
        }

        return null;
      };

      const txResult = await withTransaction<OAuthTxResult>(pool, async (client) => {
        const existingResult = await resolveExistingUser(client);
        if (existingResult) {
          return existingResult;
        }

        // Path C: New User Sign-Up (serialized via advisory lock 72839104)
        const isAdminBootstrap = await shouldBootstrapAdmin(client);

        // Re-check under advisory lock to make simultaneous duplicate callbacks race-free
        const racedResult = await resolveExistingUser(client);
        if (racedResult) {
          return racedResult;
        }

        const uid = generateServerId('usr');
        const role: UserRole = isAdminBootstrap ? 'admin' : 'user';
        const status: ApprovalStatus = isAdminBootstrap ? 'approved' : 'pending';

        await client.query(
          `INSERT INTO users (uid, email, password_hash, google_sub, display_name, role, status, currency_symbol)
           VALUES ($1, $2, NULL, $3, $4, $5, $6, $7)`,
          [uid, normalizedEmail, googleSub, displayName, role, status, safeCurrencySymbol]
        );
        const token = await createSession(client, uid);
        return { ok: true, sessionToken: token };
      });

      if (!txResult.ok) {
        res.redirect(buildOAuthErrorRedirect(txResult.errorCode, errorOpts));
        return;
      }

      setSessionCookie(req, res, txResult.sessionToken);
      const nextUrl = safeInvite ? `/?invite=${encodeURIComponent(safeInvite)}` : '/';
      res.redirect(nextUrl);
    })
  );

  // ===========================================================================
  // WORKSPACE STATE SNAPSHOT
  // ===========================================================================
  app.get(
    '/api/state',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const activeFamilyId = await getVerifiedActiveFamilyId(pool, user);

        const [
          personalAccRes,
          personalEntRes,
          familyRowRes,
          familyMembersRes,
          familyAccRes,
          sharedPersonalAccRes,
          familyEntRes,
          sharedPersonalEntRes,
          allUsersRes,
        ] = await Promise.all([
          pool.query<AccountQueryRow>(
            `${ACCOUNT_SELECT}
             WHERE a.scope = 'personal' AND a.owner_id = $1
             ORDER BY a.created_at ASC`,
            [user.uid]
          ),
          pool.query<EntryQueryRow>(
            `${ENTRY_SELECT}
             WHERE e.scope = 'personal' AND e.owner_id = $1
             ORDER BY e.entry_date DESC, e.created_at DESC`,
            [user.uid]
          ),
          activeFamilyId
            ? pool.query<{
                id: string;
                name: string;
                invite_code: string;
                created_by: string | null;
                created_at: Date | string;
                updated_at: Date | string;
              }>('SELECT * FROM families WHERE id = $1', [activeFamilyId])
            : Promise.resolve({ rows: [] }),
          activeFamilyId
            ? pool.query<{ uid: string; display_name: string }>(
                `SELECT u.uid, u.display_name
                   FROM family_members fm
                   JOIN users u ON u.uid = fm.user_id
                  WHERE fm.family_id = $1
                  ORDER BY fm.joined_at ASC`,
                [activeFamilyId]
              )
            : Promise.resolve({ rows: [] }),
          activeFamilyId
            ? pool.query<AccountQueryRow>(
                `${ACCOUNT_SELECT}
                 WHERE a.scope = 'family' AND a.family_id = $1
                 ORDER BY a.created_at ASC`,
                [activeFamilyId]
              )
            : Promise.resolve({ rows: [] }),
          activeFamilyId
            ? pool.query<AccountQueryRow>(
                `${ACCOUNT_SELECT}
                 WHERE a.scope = 'personal'
                   AND a.visible_to_family = TRUE
                   AND a.shared_family_id = $1
                 ORDER BY a.created_at ASC`,
                [activeFamilyId]
              )
            : Promise.resolve({ rows: [] }),
          activeFamilyId
            ? pool.query<EntryQueryRow>(
                `${ENTRY_SELECT}
                 WHERE e.scope = 'family' AND e.family_id = $1
                 ORDER BY e.entry_date DESC, e.created_at DESC`,
                [activeFamilyId]
              )
            : Promise.resolve({ rows: [] }),
          activeFamilyId
            ? pool.query<EntryQueryRow>(
                `${ENTRY_SELECT}
                 WHERE e.scope = 'personal'
                   AND a.visible_to_family = TRUE
                   AND a.shared_family_id = $1
                 ORDER BY e.entry_date DESC, e.created_at DESC`,
                [activeFamilyId]
              )
            : Promise.resolve({ rows: [] }),
          user.role === 'admin'
            ? pool.query<UserRow>('SELECT * FROM users ORDER BY created_at DESC')
            : Promise.resolve({ rows: [] }),
        ]);

        let family: FamilyWorkspace | null = null;
        if (familyRowRes.rows[0]) {
          const f = familyRowRes.rows[0];
          family = {
            id: f.id,
            name: f.name,
            inviteCode: f.invite_code,
            createdBy: f.created_by || '',
            memberIds: familyMembersRes.rows.map((m) => m.uid),
            memberNames: familyMembersRes.rows.map((m) => m.display_name),
            createdAt: toIso(f.created_at),
            updatedAt: toIso(f.updated_at),
          };
        }

        const profile: UserProfile = {
          ...mapUserRow(user),
          familyId: activeFamilyId || '',
        };

        res.json({
          profile,
          family,
          personalAccounts: personalAccRes.rows.map(mapAccountRow),
          familyAccounts: familyAccRes.rows.map(mapAccountRow),
          sharedPersonalAccounts: sharedPersonalAccRes.rows.map(mapAccountRow),
          personalEntries: personalEntRes.rows.map(mapEntryRow),
          familyEntries: familyEntRes.rows.map(mapEntryRow),
          sharedPersonalEntries: sharedPersonalEntRes.rows.map(mapEntryRow),
          allUsers: allUsersRes.rows.map(mapUserRow),
        });
      },
      { approved: true }
    )
  );

  // ===========================================================================
  // GUEST LOCAL-STORAGE DATA SYNC (ATOMIC & IDEMPOTENT)
  // ===========================================================================
  app.post(
    '/api/sync/guest-data',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
          throw new HttpError(400, 'Invalid guest sync payload.');
        }

        // 1. Batch envelope validation
        const rawSyncId = (req.body as Record<string, unknown>).syncId;
        if (
          typeof rawSyncId !== 'string' ||
          rawSyncId.length < 8 ||
          rawSyncId.length > VALIDATION_LIMITS.ID_MAX_LENGTH ||
          !VALIDATION_LIMITS.ID_PATTERN.test(rawSyncId)
        ) {
          throw new HttpError(
            400,
            'syncId must be 8–128 characters containing only letters, digits, hyphens, or underscores.'
          );
        }
        const syncId = rawSyncId;

        const rawAccounts = (req.body as Record<string, unknown>).accounts;
        const rawEntries = (req.body as Record<string, unknown>).entries;
        if (!Array.isArray(rawAccounts)) {
          throw new HttpError(400, 'accounts must be an array.');
        }
        if (!Array.isArray(rawEntries)) {
          throw new HttpError(400, 'entries must be an array.');
        }
        if (rawAccounts.length > VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS) {
          throw new HttpError(
            400,
            `Guest sync batch cannot exceed ${VALIDATION_LIMITS.SYNC_MAX_ACCOUNTS} accounts.`
          );
        }
        if (rawEntries.length > VALIDATION_LIMITS.SYNC_MAX_ENTRIES) {
          throw new HttpError(
            400,
            `Guest sync batch cannot exceed ${VALIDATION_LIMITS.SYNC_MAX_ENTRIES} entries.`
          );
        }

        // Empty payload no-op (no DB writes, no guest_sync_batches row)
        if (rawAccounts.length === 0 && rawEntries.length === 0) {
          const emptyResult: GuestSyncResponse = {
            ok: true,
            alreadySynced: false,
            accountsImported: 0,
            entriesImported: 0,
            accountIdMap: {},
          };
          res.json(emptyResult);
          return;
        }
        if (rawAccounts.length === 0 && rawEntries.length > 0) {
          throw new HttpError(400, 'Entries cannot reference missing accounts.');
        }

        const serverNowIso = new Date().toISOString();

        // 2. Accounts validation
        interface ValidatedSyncAccount {
          clientId: string;
          name: string;
          category: AccountCategory;
          claimedBalanceCents: number;
          computedBalanceCents: number;
          createdAt: string;
          updatedAt: string;
        }

        const validatedAccounts: ValidatedSyncAccount[] = [];
        const accountsByClientId = new Map<string, ValidatedSyncAccount>();

        for (const item of rawAccounts) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new HttpError(400, 'Each guest account must be an object.');
          }
          const acc = item as Record<string, unknown>;
          const clientId = acc.clientId;
          if (
            typeof clientId !== 'string' ||
            clientId.length < 1 ||
            clientId.length > VALIDATION_LIMITS.ID_MAX_LENGTH ||
            !VALIDATION_LIMITS.ID_PATTERN.test(clientId)
          ) {
            throw new HttpError(400, 'Each guest account must have a valid clientId.');
          }
          if (accountsByClientId.has(clientId)) {
            throw new HttpError(400, 'Duplicate account clientId in guest sync payload.');
          }

          const name = typeof acc.name === 'string' ? acc.name.trim() : '';
          if (!name || name.length > VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH) {
            throw new HttpError(
              400,
              `Account name is required (max ${VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH} chars).`
            );
          }

          const category = validateCategory(acc.category);
          if (typeof acc.balance !== 'number') {
            throw new HttpError(400, 'Please provide a valid amount.');
          }
          const claimedBalanceCents = amountToCents(acc.balance, true, true);
          const createdAt = normalizeSyncTimestamp(acc.createdAt, serverNowIso);
          const updatedAt = normalizeSyncTimestamp(acc.updatedAt, serverNowIso);

          // Note: any client-sent scope, ownerId, familyId, visibleToFamily, or sharedFamilyId
          // is deliberately ignored; server unconditionally enforces personal ownership.
          const validated: ValidatedSyncAccount = {
            clientId,
            name,
            category,
            claimedBalanceCents,
            computedBalanceCents: 0,
            createdAt,
            updatedAt,
          };
          validatedAccounts.push(validated);
          accountsByClientId.set(clientId, validated);
        }

        // 3. Entries validation
        interface ValidatedSyncEntry {
          clientId: string;
          accountClientId: string;
          type: EntryType;
          amountCents: number;
          date: string;
          note: string;
          isTransfer: boolean;
          transferGroupClientId: string;
          counterpartyAccountClientId: string;
          counterpartyAccountName: string;
          createdAt: string;
          updatedAt: string;
        }

        const validatedEntries: ValidatedSyncEntry[] = [];
        const seenEntryClientIds = new Set<string>();
        const transferGroups = new Map<string, ValidatedSyncEntry[]>();

        for (const item of rawEntries) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new HttpError(400, 'Each guest entry must be an object.');
          }
          const ent = item as Record<string, unknown>;
          const clientId = ent.clientId;
          if (
            typeof clientId !== 'string' ||
            clientId.length < 1 ||
            clientId.length > VALIDATION_LIMITS.ID_MAX_LENGTH ||
            !VALIDATION_LIMITS.ID_PATTERN.test(clientId)
          ) {
            throw new HttpError(400, 'Each guest entry must have a valid clientId.');
          }
          if (seenEntryClientIds.has(clientId)) {
            throw new HttpError(400, 'Duplicate entry clientId in guest sync payload.');
          }
          seenEntryClientIds.add(clientId);

          const accountClientId = ent.accountClientId;
          if (typeof accountClientId !== 'string' || !accountsByClientId.has(accountClientId)) {
            throw new HttpError(400, 'Entry references an unknown account.');
          }

          if (typeof ent.amount !== 'number') {
            throw new HttpError(400, 'Please provide a valid amount.');
          }
          const amountCents = amountToCents(ent.amount, false, false);
          if (amountCents <= 0) {
            throw new HttpError(400, 'Amount must be greater than 0.');
          }

          const date = validateDate(ent.date);
          if (ent.note !== undefined && typeof ent.note !== 'string') {
            throw new HttpError(400, 'Entry note must be a string.');
          }
          const note = validateNote(ent.note);

          if (typeof ent.isTransfer !== 'boolean') {
            throw new HttpError(400, 'Entry isTransfer flag must be a boolean.');
          }
          const isTransfer = ent.isTransfer;
          const rawType = ent.type;
          const rawTransferGroupId = ent.transferGroupClientId;
          const rawCounterpartyId = ent.counterpartyAccountClientId;
          const rawCounterpartyName = ent.counterpartyAccountName;

          let type: EntryType;
          let transferGroupClientId = '';
          let counterpartyAccountClientId = '';
          let counterpartyAccountName = '';

          if (!isTransfer) {
            if (rawType !== 'deposit' && rawType !== 'withdrawal') {
              throw new HttpError(400, 'Non-transfer entry type must be deposit or withdrawal.');
            }
            if (rawTransferGroupId !== undefined && rawTransferGroupId !== '') {
              throw new HttpError(400, 'Non-transfer entry cannot have a transferGroupClientId.');
            }
            if (rawCounterpartyId !== undefined && rawCounterpartyId !== '') {
              throw new HttpError(
                400,
                'Non-transfer entry cannot have a counterpartyAccountClientId.'
              );
            }
            type = rawType;
          } else {
            if (rawType !== 'transfer_in' && rawType !== 'transfer_out') {
              throw new HttpError(400, 'Transfer entry type must be transfer_in or transfer_out.');
            }
            if (
              typeof rawTransferGroupId !== 'string' ||
              rawTransferGroupId.length < 1 ||
              rawTransferGroupId.length > VALIDATION_LIMITS.ID_MAX_LENGTH ||
              !VALIDATION_LIMITS.ID_PATTERN.test(rawTransferGroupId)
            ) {
              throw new HttpError(400, 'Transfer entry requires a valid transferGroupClientId.');
            }
            if (rawCounterpartyName !== undefined && typeof rawCounterpartyName !== 'string') {
              throw new HttpError(400, 'Counterparty account name must be a string.');
            }
            const trimmedCounterpartyName =
              typeof rawCounterpartyName === 'string' ? rawCounterpartyName.trim() : '';
            if (trimmedCounterpartyName.length > VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH) {
              throw new HttpError(
                400,
                `Counterparty account name cannot exceed ${VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH} characters.`
              );
            }
            if (rawCounterpartyId !== undefined && typeof rawCounterpartyId !== 'string') {
              throw new HttpError(400, 'Invalid counterpartyAccountClientId.');
            }
            const cId = typeof rawCounterpartyId === 'string' ? rawCounterpartyId : '';
            if (cId !== '') {
              if (!accountsByClientId.has(cId)) {
                throw new HttpError(400, 'Transfer entry references an unknown counterparty account.');
              }
              if (cId === accountClientId) {
                throw new HttpError(400, 'Transfer source and destination accounts must be different.');
              }
            }

            type = rawType;
            transferGroupClientId = rawTransferGroupId;
            counterpartyAccountClientId = cId;
            counterpartyAccountName = trimmedCounterpartyName;
          }

          const createdAt = normalizeSyncTimestamp(ent.createdAt, serverNowIso);
          const updatedAt = normalizeSyncTimestamp(ent.updatedAt, serverNowIso);

          const validatedEntry: ValidatedSyncEntry = {
            clientId,
            accountClientId,
            type,
            amountCents,
            date,
            note,
            isTransfer,
            transferGroupClientId,
            counterpartyAccountClientId,
            counterpartyAccountName,
            createdAt,
            updatedAt,
          };
          validatedEntries.push(validatedEntry);

          if (isTransfer) {
            const group = transferGroups.get(transferGroupClientId);
            if (group) {
              group.push(validatedEntry);
            } else {
              transferGroups.set(transferGroupClientId, [validatedEntry]);
            }
          }
        }

        // 4. Transfer group pair integrity
        for (const legs of transferGroups.values()) {
          if (legs.length === 1) {
            if (legs[0].counterpartyAccountClientId !== '') {
              throw new HttpError(400, 'Invalid transfer pair in guest sync payload.');
            }
          } else if (legs.length === 2) {
            const outLeg = legs.find((l) => l.type === 'transfer_out');
            const inLeg = legs.find((l) => l.type === 'transfer_in');
            if (
              !outLeg ||
              !inLeg ||
              outLeg.amountCents !== inLeg.amountCents ||
              outLeg.date !== inLeg.date ||
              outLeg.accountClientId === inLeg.accountClientId ||
              outLeg.counterpartyAccountClientId !== inLeg.accountClientId ||
              inLeg.counterpartyAccountClientId !== outLeg.accountClientId
            ) {
              throw new HttpError(400, 'Invalid transfer pair in guest sync payload.');
            }
          } else {
            throw new HttpError(400, 'Invalid transfer pair in guest sync payload.');
          }
        }

        // 5. Exact cent balance verification
        for (const ent of validatedEntries) {
          const acc = accountsByClientId.get(ent.accountClientId)!;
          acc.computedBalanceCents += entrySignedCents(ent.type, ent.amountCents);
        }

        const maxBalanceCents = VALIDATION_LIMITS.MAX_AMOUNT * 100;
        for (const acc of validatedAccounts) {
          if (Math.abs(acc.computedBalanceCents) > maxBalanceCents) {
            throw new HttpError(400, 'Amount exceeds the permitted limit.');
          }
          if (acc.computedBalanceCents !== acc.claimedBalanceCents) {
            throw new HttpError(
              400,
              'Account balance does not match the sum of its ledger entries.'
            );
          }
        }

        // 6. Single PostgreSQL ACID transaction with user-level serialization & idempotency
        const syncResponse = await withTransaction(pool, async (client): Promise<GuestSyncResponse> => {
          const lockedUser = await client.query<{ uid: string; status: ApprovalStatus }>(
            'SELECT uid, status FROM users WHERE uid = $1 FOR UPDATE',
            [user.uid]
          );
          if (!lockedUser.rows[0]) {
            throw new HttpError(404, 'User not found.');
          }
          if (lockedUser.rows[0].status !== 'approved') {
            throw new HttpError(403, 'Account is awaiting administrator approval.');
          }

          const existingBatch = await client.query<{
            accounts_imported: number;
            entries_imported: number;
            account_id_map: Record<string, string> | null;
          }>(
            `SELECT accounts_imported, entries_imported, account_id_map
               FROM guest_sync_batches
              WHERE user_id = $1 AND sync_id = $2`,
            [user.uid, syncId]
          );
          if (existingBatch.rows[0]) {
            const batch = existingBatch.rows[0];
            return {
              ok: true,
              alreadySynced: true,
              accountsImported: Number(batch.accounts_imported),
              entriesImported: Number(batch.entries_imported),
              accountIdMap:
                batch.account_id_map && typeof batch.account_id_map === 'object'
                  ? batch.account_id_map
                  : {},
            };
          }

          // Generate fresh server IDs & deterministic mapping
          const accountIdMap: Record<string, string> = {};
          const accIds: string[] = [];
          const accNames: string[] = [];
          const accCategories: string[] = [];
          const accBalanceCents: string[] = [];
          const accCreatedAts: string[] = [];
          const accUpdatedAts: string[] = [];

          for (const acc of validatedAccounts) {
            const serverAccId = generateServerId('acc');
            accountIdMap[acc.clientId] = serverAccId;
            accIds.push(serverAccId);
            accNames.push(acc.name);
            accCategories.push(acc.category);
            accBalanceCents.push(String(acc.computedBalanceCents));
            accCreatedAts.push(acc.createdAt);
            accUpdatedAts.push(acc.updatedAt);
          }

          await client.query(
            `INSERT INTO accounts (
               id, name, category, scope, owner_id, family_id,
               balance_cents, visible_to_family, shared_family_id,
               created_at, updated_at
             )
             SELECT
               v.id, v.name, v.category, 'personal', $1, NULL,
               v.balance_cents, FALSE, NULL,
               v.created_at, v.updated_at
             FROM UNNEST(
               $2::text[],
               $3::text[],
               $4::text[],
               $5::bigint[],
               $6::timestamptz[],
               $7::timestamptz[]
             ) AS v(id, name, category, balance_cents, created_at, updated_at)`,
            [
              user.uid,
              accIds,
              accNames,
              accCategories,
              accBalanceCents,
              accCreatedAts,
              accUpdatedAts,
            ]
          );

          if (validatedEntries.length > 0) {
            const transferGroupIdMap = new Map<string, string>();
            for (const groupClientId of transferGroups.keys()) {
              transferGroupIdMap.set(groupClientId, generateServerId('trf'));
            }

            const entIds: string[] = [];
            const entAccountIds: string[] = [];
            const entTypes: string[] = [];
            const entAmountCents: string[] = [];
            const entDates: string[] = [];
            const entNotes: string[] = [];
            const entIsTransfers: boolean[] = [];
            const entTransferGroupIds: (string | null)[] = [];
            const entCounterpartyIds: (string | null)[] = [];
            const entCounterpartyNames: string[] = [];
            const entCreatedAts: string[] = [];
            const entUpdatedAts: string[] = [];

            for (const ent of validatedEntries) {
              entIds.push(generateServerId('ent'));
              entAccountIds.push(accountIdMap[ent.accountClientId]);
              entTypes.push(ent.type);
              entAmountCents.push(String(ent.amountCents));
              entDates.push(ent.date);
              entNotes.push(ent.note);
              entIsTransfers.push(ent.isTransfer);
              entTransferGroupIds.push(
                ent.isTransfer ? (transferGroupIdMap.get(ent.transferGroupClientId) ?? null) : null
              );
              entCounterpartyIds.push(
                ent.isTransfer && ent.counterpartyAccountClientId
                  ? accountIdMap[ent.counterpartyAccountClientId]
                  : null
              );
              entCounterpartyNames.push(
                ent.isTransfer
                  ? ent.counterpartyAccountClientId
                    ? accountsByClientId.get(ent.counterpartyAccountClientId)!.name
                    : ent.counterpartyAccountName
                  : ''
              );
              entCreatedAts.push(ent.createdAt);
              entUpdatedAts.push(ent.updatedAt);
            }

            await client.query(
              `INSERT INTO entries (
                 id, account_id, scope, owner_id, family_id, type,
                 amount_cents, entry_date, note, is_transfer,
                 transfer_group_id, counterparty_account_id, counterparty_account_name,
                 created_by_uid, created_at, updated_at
               )
               SELECT
                 v.id, v.account_id, 'personal', $1, NULL, v.type,
                 v.amount_cents, v.entry_date, v.note, v.is_transfer,
                 v.transfer_group_id, v.counterparty_account_id, v.counterparty_account_name,
                 $1, v.created_at, v.updated_at
               FROM UNNEST(
                 $2::text[],
                 $3::text[],
                 $4::text[],
                 $5::bigint[],
                 $6::text[],
                 $7::text[],
                 $8::boolean[],
                 $9::text[],
                 $10::text[],
                 $11::text[],
                 $12::timestamptz[],
                 $13::timestamptz[]
               ) AS v(
                 id, account_id, type, amount_cents, entry_date, note, is_transfer,
                 transfer_group_id, counterparty_account_id, counterparty_account_name,
                 created_at, updated_at
               )`,
              [
                user.uid,
                entIds,
                entAccountIds,
                entTypes,
                entAmountCents,
                entDates,
                entNotes,
                entIsTransfers,
                entTransferGroupIds,
                entCounterpartyIds,
                entCounterpartyNames,
                entCreatedAts,
                entUpdatedAts,
              ]
            );
          }

          await client.query(
            `INSERT INTO guest_sync_batches (
               user_id, sync_id, accounts_imported, entries_imported, account_id_map
             ) VALUES ($1, $2, $3, $4, $5::jsonb)`,
            [
              user.uid,
              syncId,
              validatedAccounts.length,
              validatedEntries.length,
              JSON.stringify(accountIdMap),
            ]
          );

          return {
            ok: true,
            alreadySynced: false,
            accountsImported: validatedAccounts.length,
            entriesImported: validatedEntries.length,
            accountIdMap,
          };
        });

        res.json(syncResponse);
      },
      { approved: true }
    )
  );

  // ===========================================================================
  // ACCOUNTS CRUD
  // ===========================================================================
  app.post(
    '/api/accounts',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name || name.length > VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH) {
          throw new HttpError(
            400,
            `Account name is required (max ${VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH} chars).`
          );
        }
        const category = validateCategory(req.body?.category);
        const scope = validateScope(req.body?.scope);
        const initialCents = amountToCents(req.body?.initialBalance ?? 0, true, true);
        const requestedVisible = Boolean(req.body?.visibleToFamily);

        const account = await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          if (scope === 'family' && !activeFamilyId) {
            throw new HttpError(400, 'Join or create a Family workspace first.');
          }

          const familyId = scope === 'family' ? activeFamilyId : null;
          const visibleToFamily = scope === 'personal' && Boolean(activeFamilyId) && requestedVisible;
          const sharedFamilyId = visibleToFamily ? activeFamilyId : null;
          const accountId = generateServerId('acc');

          await client.query(
            `INSERT INTO accounts (
               id, name, category, scope, owner_id, family_id,
               balance_cents, visible_to_family, shared_family_id
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              accountId,
              name,
              category,
              scope,
              user.uid,
              familyId,
              initialCents,
              visibleToFamily,
              sharedFamilyId,
            ]
          );

          if (initialCents !== 0) {
            const entryId = generateServerId('ent');
            await client.query(
              `INSERT INTO entries (
                 id, account_id, scope, owner_id, family_id, type,
                 amount_cents, entry_date, note, is_transfer,
                 transfer_group_id, counterparty_account_id, counterparty_account_name,
                 created_by_uid
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, NULL, NULL, '', $10)`,
              [
                entryId,
                accountId,
                scope,
                user.uid,
                familyId,
                initialCents > 0 ? 'deposit' : 'withdrawal',
                Math.abs(initialCents),
                todayDateString(),
                'Opening account balance',
                user.uid,
              ]
            );
          }

          const created = await client.query<AccountQueryRow>(
            `${ACCOUNT_SELECT} WHERE a.id = $1`,
            [accountId]
          );
          return mapAccountRow(created.rows[0]);
        });

        res.status(201).json({ account });
      },
      { approved: true }
    )
  );

  app.patch(
    '/api/accounts/:id',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const accountId = String(req.params.id);

        const account = await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          const found = await client.query<{
            id: string;
            name: string;
            category: AccountCategory;
            scope: WorkspaceScope;
            owner_id: string;
            family_id: string | null;
            visible_to_family: boolean;
            shared_family_id: string | null;
          }>('SELECT * FROM accounts WHERE id = $1 FOR UPDATE', [accountId]);

          const existing = found.rows[0];
          if (!existing) {
            throw new HttpError(404, 'Account not found.');
          }
          if (!canMutateAccountRow(existing, user.uid, activeFamilyId)) {
            throw new HttpError(403, 'You do not have permission to edit this account.');
          }

          const nextName =
            req.body?.name !== undefined
              ? String(req.body.name).trim()
              : existing.name;
          if (!nextName || nextName.length > VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH) {
            throw new HttpError(
              400,
              `Account name is required (max ${VALIDATION_LIMITS.ACCOUNT_NAME_MAX_LENGTH} chars).`
            );
          }
          const nextCategory =
            req.body?.category !== undefined
              ? validateCategory(req.body.category)
              : existing.category;

          let nextVisible = existing.visible_to_family;
          let nextSharedFamilyId = existing.shared_family_id;
          if (req.body?.visibleToFamily !== undefined) {
            if (existing.scope !== 'personal') {
              nextVisible = false;
              nextSharedFamilyId = null;
            } else {
              const wantsVisible = Boolean(req.body.visibleToFamily);
              if (wantsVisible && !activeFamilyId) {
                throw new HttpError(
                  400,
                  'Join or create a Family workspace first to share a personal account.'
                );
              }
              nextVisible = wantsVisible;
              nextSharedFamilyId = wantsVisible ? activeFamilyId : null;
            }
          }

          await client.query(
            `UPDATE accounts
                SET name = $1,
                    category = $2,
                    visible_to_family = $3,
                    shared_family_id = $4,
                    updated_at = NOW()
              WHERE id = $5`,
            [nextName, nextCategory, nextVisible, nextSharedFamilyId, accountId]
          );

          // Keep historical counterparty_account_name fallback synced as well
          if (nextName !== existing.name) {
            await client.query(
              `UPDATE entries
                  SET counterparty_account_name = $1,
                      updated_at = NOW()
                WHERE counterparty_account_id = $2`,
              [nextName, accountId]
            );
          }

          const updated = await client.query<AccountQueryRow>(
            `${ACCOUNT_SELECT} WHERE a.id = $1`,
            [accountId]
          );
          return mapAccountRow(updated.rows[0]);
        });

        res.json({ account });
      },
      { approved: true }
    )
  );

  app.delete(
    '/api/accounts/:id',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const accountId = String(req.params.id);

        await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          const found = await client.query<{
            id: string;
            scope: WorkspaceScope;
            owner_id: string;
            family_id: string | null;
          }>('SELECT id, scope, owner_id, family_id FROM accounts WHERE id = $1 FOR UPDATE', [
            accountId,
          ]);
          const existing = found.rows[0];
          if (!existing) {
            throw new HttpError(404, 'Account not found.');
          }
          if (!canMutateAccountRow(existing, user.uid, activeFamilyId)) {
            throw new HttpError(403, 'You do not have permission to delete this account.');
          }

          // ON DELETE CASCADE cleanly deletes all entries for this account in one statement
          await client.query('DELETE FROM accounts WHERE id = $1', [accountId]);
        });

        res.json({ ok: true });
      },
      { approved: true }
    )
  );

  // ===========================================================================
  // LEDGER ENTRIES & TRANSFERS (ACID TRANSACTIONS WITH FOR UPDATE LOCKS)
  // ===========================================================================
  app.post(
    '/api/entries',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : '';
        if (!accountId) {
          throw new HttpError(400, 'Target account is required.');
        }
        const date = validateDate(req.body?.date);
        const note = validateNote(req.body?.note);
        const hasTargetBalance =
          req.body?.targetBalance !== undefined && req.body?.targetBalance !== null;

        const result = await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          const accRes = await client.query<{
            id: string;
            name: string;
            scope: WorkspaceScope;
            owner_id: string;
            family_id: string | null;
            balance_cents: string | number;
          }>('SELECT * FROM accounts WHERE id = $1 FOR UPDATE', [accountId]);

          const acc = accRes.rows[0];
          if (!acc) {
            throw new HttpError(404, 'Target account not found.');
          }
          if (!canMutateAccountRow(acc, user.uid, activeFamilyId)) {
            throw new HttpError(403, 'Target account is view-only.');
          }

          const currentCents = Number(acc.balance_cents);
          let resolvedType: 'deposit' | 'withdrawal';
          let resolvedAmountCents: number;
          let nextBalanceCents: number;

          if (hasTargetBalance) {
            const targetCents = amountToCents(req.body.targetBalance, true, true);
            const deltaCents = targetCents - currentCents;
            if (deltaCents === 0) {
              throw new HttpError(400, 'Account balance already matches the entered total.');
            }
            if (Math.abs(deltaCents) > VALIDATION_LIMITS.MAX_AMOUNT * 100) {
              throw new HttpError(400, 'Calculated balance adjustment exceeds the single-entry limit.');
            }
            resolvedType = deltaCents > 0 ? 'deposit' : 'withdrawal';
            resolvedAmountCents = Math.abs(deltaCents);
            nextBalanceCents = targetCents;
          } else {
            if (req.body?.type !== 'deposit' && req.body?.type !== 'withdrawal') {
              throw new HttpError(400, 'Entry type must be deposit or withdrawal.');
            }
            resolvedType = req.body.type;
            resolvedAmountCents = amountToCents(req.body?.amount, false, false);
            nextBalanceCents = currentCents + entrySignedCents(resolvedType, resolvedAmountCents);
          }

          if (Math.abs(nextBalanceCents) > VALIDATION_LIMITS.MAX_AMOUNT * 100) {
            throw new HttpError(400, 'Resulting account balance exceeds permitted bounds.');
          }

          const entryId = generateServerId('ent');
          await client.query(
            `INSERT INTO entries (
               id, account_id, scope, owner_id, family_id, type,
               amount_cents, entry_date, note, is_transfer,
               transfer_group_id, counterparty_account_id, counterparty_account_name,
               created_by_uid
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, FALSE, NULL, NULL, '', $10)`,
            [
              entryId,
              acc.id,
              acc.scope,
              user.uid,
              acc.scope === 'family' ? acc.family_id : null,
              resolvedType,
              resolvedAmountCents,
              date,
              note,
              user.uid,
            ]
          );

          await client.query(
            'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
            [nextBalanceCents, acc.id]
          );

          const entryRes = await client.query<EntryQueryRow>(
            `${ENTRY_SELECT} WHERE e.id = $1`,
            [entryId]
          );
          return {
            entry: mapEntryRow(entryRes.rows[0]),
            accountName: acc.name,
            nextBalance: centsToAmount(nextBalanceCents),
            signedDelta: centsToAmount(nextBalanceCents - currentCents),
            resolvedType,
            resolvedAmount: centsToAmount(resolvedAmountCents),
          };
        });

        res.status(201).json(result);
      },
      { approved: true }
    )
  );

  app.patch(
    '/api/entries/:id',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const entryId = String(req.params.id);
        const newAmountCents = amountToCents(req.body?.amount, false, false);
        const date = validateDate(req.body?.date);
        const note = validateNote(req.body?.note);

        await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          const entryRes = await client.query<{
            id: string;
            account_id: string;
            scope: WorkspaceScope;
            owner_id: string;
            family_id: string | null;
            type: EntryType;
            amount_cents: string | number;
            is_transfer: boolean;
            transfer_group_id: string | null;
            counterparty_account_id: string | null;
          }>('SELECT * FROM entries WHERE id = $1 FOR UPDATE', [entryId]);

          const entry = entryRes.rows[0];
          if (!entry) {
            throw new HttpError(404, 'Ledger entry not found.');
          }
          if (!canMutateAccountRow(entry, user.uid, activeFamilyId)) {
            throw new HttpError(403, 'You do not have permission to edit this entry.');
          }

          if (entry.is_transfer && entry.transfer_group_id) {
            const sibRes = await client.query<{
              id: string;
              account_id: string;
              scope: WorkspaceScope;
              owner_id: string;
              family_id: string | null;
              type: EntryType;
              amount_cents: string | number;
            }>(
              'SELECT * FROM entries WHERE transfer_group_id = $1 AND id <> $2 FOR UPDATE',
              [entry.transfer_group_id, entry.id]
            );
            const sibling = sibRes.rows[0];

            // Prevent another family member from editing a Personal<->Family transfer they don't own
            if (sibling && !canMutateAccountRow(sibling, user.uid, activeFamilyId)) {
              throw new HttpError(
                403,
                'Only the transfer owner can edit a cross-workspace transfer.'
              );
            }

            const accountIdsToLock = sibling
              ? Array.from(new Set([entry.account_id, sibling.account_id])).sort()
              : [entry.account_id];
            const accRows = await client.query<{ id: string; balance_cents: string | number }>(
              'SELECT id, balance_cents FROM accounts WHERE id = ANY($1) ORDER BY id FOR UPDATE',
              [accountIdsToLock]
            );
            const balances = new Map(accRows.rows.map((r) => [r.id, Number(r.balance_cents)]));

            const diff =
              entrySignedCents(entry.type, newAmountCents) -
              entrySignedCents(entry.type, Number(entry.amount_cents));

            await client.query(
              `UPDATE entries
                  SET amount_cents = $1, entry_date = $2, note = $3, updated_at = NOW()
                WHERE id = $4`,
              [newAmountCents, date, note, entry.id]
            );
            if (balances.has(entry.account_id)) {
              await client.query(
                'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
                [balances.get(entry.account_id)! + diff, entry.account_id]
              );
            }

            if (sibling) {
              const sibDiff =
                entrySignedCents(sibling.type, newAmountCents) -
                entrySignedCents(sibling.type, Number(sibling.amount_cents));
              await client.query(
                `UPDATE entries
                    SET amount_cents = $1, entry_date = $2, note = $3, updated_at = NOW()
                  WHERE id = $4`,
                [newAmountCents, date, note, sibling.id]
              );
              if (balances.has(sibling.account_id)) {
                await client.query(
                  'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
                  [balances.get(sibling.account_id)! + sibDiff, sibling.account_id]
                );
              }
            }
          } else {
            const newType = req.body?.type;
            if (newType !== 'deposit' && newType !== 'withdrawal') {
              throw new HttpError(400, 'Entry type must be deposit or withdrawal.');
            }
            const accRes = await client.query<{ balance_cents: string | number }>(
              'SELECT balance_cents FROM accounts WHERE id = $1 FOR UPDATE',
              [entry.account_id]
            );
            if (!accRes.rows[0]) {
              throw new HttpError(404, 'Associated account not found.');
            }

            const diff =
              entrySignedCents(newType, newAmountCents) -
              entrySignedCents(entry.type, Number(entry.amount_cents));
            const nextBalance = Number(accRes.rows[0].balance_cents) + diff;

            await client.query(
              `UPDATE entries
                  SET type = $1, amount_cents = $2, entry_date = $3, note = $4, updated_at = NOW()
                WHERE id = $5`,
              [newType, newAmountCents, date, note, entry.id]
            );
            await client.query(
              'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
              [nextBalance, entry.account_id]
            );
          }
        });

        res.json({ ok: true });
      },
      { approved: true }
    )
  );

  app.delete(
    '/api/entries/:id',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const entryId = String(req.params.id);

        await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          const entryRes = await client.query<{
            id: string;
            account_id: string;
            scope: WorkspaceScope;
            owner_id: string;
            family_id: string | null;
            type: EntryType;
            amount_cents: string | number;
            is_transfer: boolean;
            transfer_group_id: string | null;
          }>('SELECT * FROM entries WHERE id = $1 FOR UPDATE', [entryId]);

          const entry = entryRes.rows[0];
          if (!entry) {
            throw new HttpError(404, 'Ledger entry not found.');
          }
          if (!canMutateAccountRow(entry, user.uid, activeFamilyId)) {
            throw new HttpError(403, 'You do not have permission to delete this entry.');
          }

          let sibling:
            | {
                id: string;
                account_id: string;
                scope: WorkspaceScope;
                owner_id: string;
                family_id: string | null;
                type: EntryType;
                amount_cents: string | number;
              }
            | undefined;

          if (entry.is_transfer && entry.transfer_group_id) {
            const sibRes = await client.query<{
              id: string;
              account_id: string;
              scope: WorkspaceScope;
              owner_id: string;
              family_id: string | null;
              type: EntryType;
              amount_cents: string | number;
            }>(
              'SELECT * FROM entries WHERE transfer_group_id = $1 AND id <> $2 FOR UPDATE',
              [entry.transfer_group_id, entry.id]
            );
            sibling = sibRes.rows[0];
            if (sibling && !canMutateAccountRow(sibling, user.uid, activeFamilyId)) {
              throw new HttpError(
                403,
                'Only the transfer owner can delete a cross-workspace transfer.'
              );
            }
          }

          const accountIdsToLock = sibling
            ? Array.from(new Set([entry.account_id, sibling.account_id])).sort()
            : [entry.account_id];
          const accRows = await client.query<{ id: string; balance_cents: string | number }>(
            'SELECT id, balance_cents FROM accounts WHERE id = ANY($1) ORDER BY id FOR UPDATE',
            [accountIdsToLock]
          );
          const balances = new Map(accRows.rows.map((r) => [r.id, Number(r.balance_cents)]));

          await client.query('DELETE FROM entries WHERE id = $1', [entry.id]);
          if (balances.has(entry.account_id)) {
            const reverse = -entrySignedCents(entry.type, Number(entry.amount_cents));
            await client.query(
              'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
              [balances.get(entry.account_id)! + reverse, entry.account_id]
            );
          }

          if (sibling) {
            await client.query('DELETE FROM entries WHERE id = $1', [sibling.id]);
            if (balances.has(sibling.account_id)) {
              const sibReverse = -entrySignedCents(sibling.type, Number(sibling.amount_cents));
              await client.query(
                'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
                [balances.get(sibling.account_id)! + sibReverse, sibling.account_id]
              );
            }
          }
        });

        res.json({ ok: true });
      },
      { approved: true }
    )
  );

  app.post(
    '/api/transfers',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const fromAccountId =
          typeof req.body?.fromAccountId === 'string' ? req.body.fromAccountId : '';
        const toAccountId = typeof req.body?.toAccountId === 'string' ? req.body.toAccountId : '';
        if (!fromAccountId || !toAccountId) {
          throw new HttpError(400, 'Source and destination accounts are required.');
        }
        if (fromAccountId === toAccountId) {
          throw new HttpError(400, 'Source and destination accounts must be different.');
        }
        const amountCents = amountToCents(req.body?.amount, false, false);
        const date = validateDate(req.body?.date);
        const note = validateNote(req.body?.note);

        const summary = await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          // Lock accounts in deterministic ID order to avoid deadlocks under concurrent transfers
          const orderedIds = [fromAccountId, toAccountId].sort();
          const accRes = await client.query<{
            id: string;
            name: string;
            scope: WorkspaceScope;
            owner_id: string;
            family_id: string | null;
            balance_cents: string | number;
          }>('SELECT * FROM accounts WHERE id = ANY($1) ORDER BY id FOR UPDATE', [orderedIds]);

          const fromAcc = accRes.rows.find((a) => a.id === fromAccountId);
          const toAcc = accRes.rows.find((a) => a.id === toAccountId);
          if (!fromAcc || !toAcc) {
            throw new HttpError(404, 'Source or destination account not found.');
          }
          if (
            !canMutateAccountRow(fromAcc, user.uid, activeFamilyId) ||
            !canMutateAccountRow(toAcc, user.uid, activeFamilyId)
          ) {
            throw new HttpError(403, 'You do not have write access to both transfer accounts.');
          }

          const transferGroupId = generateServerId('trf');
          const outEntryId = generateServerId('ent');
          const inEntryId = generateServerId('ent');

          await client.query(
            `INSERT INTO entries (
               id, account_id, scope, owner_id, family_id, type,
               amount_cents, entry_date, note, is_transfer,
               transfer_group_id, counterparty_account_id, counterparty_account_name,
               created_by_uid
             ) VALUES ($1, $2, $3, $4, $5, 'transfer_out', $6, $7, $8, TRUE, $9, $10, $11, $12)`,
            [
              outEntryId,
              fromAcc.id,
              fromAcc.scope,
              user.uid,
              fromAcc.scope === 'family' ? fromAcc.family_id : null,
              amountCents,
              date,
              note || `Transfer to ${toAcc.name}`,
              transferGroupId,
              toAcc.id,
              toAcc.name,
              user.uid,
            ]
          );

          await client.query(
            `INSERT INTO entries (
               id, account_id, scope, owner_id, family_id, type,
               amount_cents, entry_date, note, is_transfer,
               transfer_group_id, counterparty_account_id, counterparty_account_name,
               created_by_uid
             ) VALUES ($1, $2, $3, $4, $5, 'transfer_in', $6, $7, $8, TRUE, $9, $10, $11, $12)`,
            [
              inEntryId,
              toAcc.id,
              toAcc.scope,
              user.uid,
              toAcc.scope === 'family' ? toAcc.family_id : null,
              amountCents,
              date,
              note || `Transfer from ${fromAcc.name}`,
              transferGroupId,
              fromAcc.id,
              fromAcc.name,
              user.uid,
            ]
          );

          await client.query(
            'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
            [Number(fromAcc.balance_cents) - amountCents, fromAcc.id]
          );
          await client.query(
            'UPDATE accounts SET balance_cents = $1, updated_at = NOW() WHERE id = $2',
            [Number(toAcc.balance_cents) + amountCents, toAcc.id]
          );

          return {
            fromName: fromAcc.name,
            toName: toAcc.name,
            amount: centsToAmount(amountCents),
          };
        });

        res.status(201).json(summary);
      },
      { approved: true }
    )
  );

  // ===========================================================================
  // FAMILY WORKSPACES
  // ===========================================================================
  app.post(
    '/api/families',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name || name.length > VALIDATION_LIMITS.FAMILY_NAME_MAX_LENGTH) {
          throw new HttpError(400, 'Please enter a family name (1–80 characters).');
        }

        const result = await withTransaction(pool, async (client) => {
          const currentFamilyId = await getVerifiedActiveFamilyId(client, user);
          if (currentFamilyId) {
            throw new HttpError(409, 'Leave your current Family workspace before creating a new one.');
          }

          let inviteCode = generateInviteCode();
          for (let attempt = 0; attempt < 5; attempt++) {
            const exists = await client.query('SELECT 1 FROM families WHERE id = $1', [inviteCode]);
            if (!exists.rowCount) break;
            inviteCode = generateInviteCode();
          }

          await client.query(
            `INSERT INTO families (id, name, invite_code, created_by)
             VALUES ($1, $2, $3, $4)`,
            [inviteCode, name, inviteCode, user.uid]
          );
          await client.query(
            'INSERT INTO family_members (family_id, user_id) VALUES ($1, $2)',
            [inviteCode, user.uid]
          );
          await client.query(
            'UPDATE users SET family_id = $1, updated_at = NOW() WHERE uid = $2',
            [inviteCode, user.uid]
          );

          return { id: inviteCode, name, inviteCode };
        });

        res.status(201).json({ family: result });
      },
      { approved: true }
    )
  );

  app.post(
    '/api/families/join',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;
        const inviteCode =
          typeof req.body?.inviteCode === 'string'
            ? req.body.inviteCode.trim().toUpperCase()
            : '';
        if (!inviteCode || !VALIDATION_LIMITS.ID_PATTERN.test(inviteCode)) {
          throw new HttpError(400, 'Please enter a valid alphanumeric Family invite code.');
        }

        const result = await withTransaction(pool, async (client) => {
          const famRes = await client.query<{ id: string; name: string }>(
            'SELECT id, name FROM families WHERE invite_code = $1 FOR UPDATE',
            [inviteCode]
          );
          const family = famRes.rows[0];
          if (!family) {
            throw new HttpError(404, `No Family workspace found with invite code "${inviteCode}".`);
          }

          const membersRes = await client.query<{ user_id: string }>(
            'SELECT user_id FROM family_members WHERE family_id = $1',
            [family.id]
          );
          const alreadyMember = membersRes.rows.some((m) => m.user_id === user.uid);
          if (!alreadyMember && membersRes.rows.length >= VALIDATION_LIMITS.FAMILY_MAX_MEMBERS) {
            throw new HttpError(
              400,
              `This Family workspace has reached the maximum of ${VALIDATION_LIMITS.FAMILY_MAX_MEMBERS} members.`
            );
          }

          if (!alreadyMember) {
            await client.query(
              'INSERT INTO family_members (family_id, user_id) VALUES ($1, $2)',
              [family.id, user.uid]
            );
          }
          await client.query(
            'UPDATE users SET family_id = $1, updated_at = NOW() WHERE uid = $2',
            [family.id, user.uid]
          );

          return { id: family.id, name: family.name };
        });

        res.json({ family: result });
      },
      { approved: true }
    )
  );

  app.post(
    '/api/families/leave',
    withAuth(
      async (req, res) => {
        const user = req.authUser!;

        const leftName = await withTransaction(pool, async (client) => {
          const activeFamilyId = await getVerifiedActiveFamilyId(client, user);
          if (!activeFamilyId) {
            await client.query(
              'UPDATE users SET family_id = NULL, updated_at = NOW() WHERE uid = $1',
              [user.uid]
            );
            return null;
          }

          const famRes = await client.query<{ name: string }>(
            'SELECT name FROM families WHERE id = $1 FOR UPDATE',
            [activeFamilyId]
          );
          const famName = famRes.rows[0]?.name || activeFamilyId;

          // Revoke family visibility on all of this user's shared personal accounts
          await client.query(
            `UPDATE accounts
                SET visible_to_family = FALSE,
                    shared_family_id = NULL,
                    updated_at = NOW()
              WHERE owner_id = $1 AND scope = 'personal' AND visible_to_family = TRUE`,
            [user.uid]
          );

          await client.query(
            'DELETE FROM family_members WHERE family_id = $1 AND user_id = $2',
            [activeFamilyId, user.uid]
          );

          await client.query(
            'UPDATE users SET family_id = NULL, updated_at = NOW() WHERE uid = $1',
            [user.uid]
          );

          const remaining = await client.query<{ count: string }>(
            'SELECT COUNT(*)::text AS count FROM family_members WHERE family_id = $1',
            [activeFamilyId]
          );
          if (Number(remaining.rows[0]?.count || '0') === 0) {
            await client.query('DELETE FROM families WHERE id = $1', [activeFamilyId]);
          }

          return famName;
        });

        res.json({ ok: true, familyName: leftName });
      },
      { approved: true }
    )
  );

  // ===========================================================================
  // SELF-SERVICE USER PANEL
  // ===========================================================================
  app.patch(
    '/api/user/profile',
    withAuth(async (req, res) => {
      const user = req.authUser!;
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (!displayName || displayName.length > VALIDATION_LIMITS.DISPLAY_NAME_MAX_LENGTH) {
        throw new HttpError(400, 'Please provide your full name (1–100 characters).');
      }

      const updated = await pool.query<UserRow>(
        'UPDATE users SET display_name = $1, updated_at = NOW() WHERE uid = $2 RETURNING *',
        [displayName, user.uid]
      );
      if (!updated.rows[0]) {
        throw new HttpError(404, 'User not found.');
      }

      res.json({ user: mapUserRow(updated.rows[0]) });
    })
  );

  app.patch(
    '/api/user/preferences',
    withAuth(async (req, res) => {
      const user = req.authUser!;
      const currencySymbol = validateCurrencySymbol(req.body?.currencySymbol);

      const updated = await pool.query<UserRow>(
        'UPDATE users SET currency_symbol = $1, updated_at = NOW() WHERE uid = $2 RETURNING *',
        [currencySymbol, user.uid]
      );
      if (!updated.rows[0]) {
        throw new HttpError(404, 'User not found.');
      }

      res.json({ user: mapUserRow(updated.rows[0]) });
    })
  );

  app.patch(
    '/api/user/email',
    withAuth(async (req, res) => {
      const user = req.authUser!;
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';

      if (
        !email ||
        email.length > VALIDATION_LIMITS.EMAIL_MAX_LENGTH ||
        !VALIDATION_LIMITS.EMAIL_PATTERN.test(email)
      ) {
        throw new HttpError(400, 'Please enter a valid email address.');
      }

      if (email === user.email.toLowerCase()) {
        throw new HttpError(400, 'New email address must be different from your current email.');
      }

      if (user.password_hash !== null) {
        const currentPassword =
          typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        if (!currentPassword) {
          throw new HttpError(400, 'Current password is incorrect.');
        }
        const valid = await verifyPassword(currentPassword, user.password_hash);
        if (!valid) {
          throw new HttpError(400, 'Current password is incorrect.');
        }
      }

      const { profile, sessionToken } = await withTransaction(pool, async (client) => {
        const locked = await client.query<UserRow>(
          'SELECT * FROM users WHERE uid = $1 FOR UPDATE',
          [user.uid]
        );
        const freshUser = locked.rows[0];
        if (!freshUser) {
          throw new HttpError(404, 'User not found.');
        }
        if (freshUser.password_hash !== user.password_hash) {
          throw new HttpError(409, 'Account credentials changed concurrently. Please try again.');
        }

        const dup = await client.query(
          'SELECT 1 FROM users WHERE LOWER(email) = $1 AND uid <> $2',
          [email, user.uid]
        );
        if (dup.rowCount && dup.rowCount > 0) {
          throw new HttpError(409, 'An account with this email address already exists.');
        }

        const updated = await client.query<UserRow>(
          'UPDATE users SET email = $1, updated_at = NOW() WHERE uid = $2 RETURNING *',
          [email, user.uid]
        );
        const newToken = await rotateUserSessions(client, user.uid);
        return { profile: mapUserRow(updated.rows[0]), sessionToken: newToken };
      });

      setSessionCookie(req, res, sessionToken);
      res.json({ user: profile });
    })
  );

  app.patch(
    '/api/user/password',
    withAuth(async (req, res) => {
      const user = req.authUser!;
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

      if (
        newPassword.length < VALIDATION_LIMITS.PASSWORD_MIN_LENGTH ||
        newPassword.length > VALIDATION_LIMITS.PASSWORD_MAX_LENGTH
      ) {
        throw new HttpError(400, 'Password must be between 8 and 128 characters.');
      }

      if (user.password_hash !== null) {
        const currentPassword =
          typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
        if (!currentPassword) {
          throw new HttpError(400, 'Current password is incorrect.');
        }
        const valid = await verifyPassword(currentPassword, user.password_hash);
        if (!valid) {
          throw new HttpError(400, 'Current password is incorrect.');
        }
        if (newPassword === currentPassword) {
          throw new HttpError(400, 'New password must be different from your current password.');
        }
      }

      const nextHash = await hashPassword(newPassword);

      const { profile, sessionToken } = await withTransaction(pool, async (client) => {
        const locked = await client.query<UserRow>(
          'SELECT * FROM users WHERE uid = $1 FOR UPDATE',
          [user.uid]
        );
        const freshUser = locked.rows[0];
        if (!freshUser) {
          throw new HttpError(404, 'User not found.');
        }
        if (freshUser.password_hash !== user.password_hash) {
          throw new HttpError(409, 'Account credentials changed concurrently. Please try again.');
        }

        const updated = await client.query<UserRow>(
          'UPDATE users SET password_hash = $1, updated_at = NOW() WHERE uid = $2 RETURNING *',
          [nextHash, user.uid]
        );
        const newToken = await rotateUserSessions(client, user.uid);
        return { profile: mapUserRow(updated.rows[0]), sessionToken: newToken };
      });

      setSessionCookie(req, res, sessionToken);
      res.json({ ok: true, user: profile });
    })
  );

  app.delete(
    '/api/user',
    withAuth(async (req, res) => {
      const user = req.authUser!;

      const { deletedFamily } = await withTransaction(pool, async (client) => {
        // 1. Serialize sole-admin checks and empty-DB admin bootstrap
        await client.query('SELECT pg_advisory_xact_lock(72839104)');

        // 2. Discover all family IDs referencing this user
        const affectedRes = await client.query<{ fid: string }>(
          `SELECT DISTINCT fid FROM (
             SELECT family_id AS fid FROM family_members WHERE user_id = $1
             UNION
             SELECT id AS fid FROM families WHERE created_by = $1
             UNION
             SELECT family_id AS fid FROM accounts WHERE scope = 'family' AND owner_id = $1 AND family_id IS NOT NULL
             UNION
             SELECT family_id AS fid FROM entries WHERE scope = 'family' AND (owner_id = $1 OR created_by_uid = $1) AND family_id IS NOT NULL
           ) AS affected
           ORDER BY fid ASC`,
          [user.uid]
        );
        const affectedFamilyIds = affectedRes.rows.map((r) => r.fid);

        // 3. Lock all affected families in deterministic ascending ID order (matches families -> users order)
        let lockedFamilyIds: string[] = [];
        if (affectedFamilyIds.length > 0) {
          const lockedFamRes = await client.query<{ id: string }>(
            'SELECT id FROM families WHERE id = ANY($1) ORDER BY id FOR UPDATE',
            [affectedFamilyIds]
          );
          lockedFamilyIds = lockedFamRes.rows.map((r) => r.id);
        }

        // 4. Lock the user row
        const userRes = await client.query<UserRow>(
          'SELECT * FROM users WHERE uid = $1 FOR UPDATE',
          [user.uid]
        );
        const freshUser = userRes.rows[0];
        if (!freshUser) {
          throw new HttpError(404, 'User not found.');
        }

        // 5. Sole-Admin Protection Check
        if (freshUser.role === 'admin' && freshUser.status === 'approved') {
          const adminCheck = await client.query<{ total_others: string; other_admins: string }>(
            `SELECT COUNT(*)::text AS total_others,
                    COUNT(*) FILTER (WHERE role = 'admin' AND status = 'approved')::text AS other_admins
               FROM users
              WHERE uid <> $1`,
            [user.uid]
          );
          const totalOthers = Number(adminCheck.rows[0]?.total_others || '0');
          const otherAdmins = Number(adminCheck.rows[0]?.other_admins || '0');
          if (totalOthers > 0 && otherAdmins === 0) {
            throw new HttpError(
              409,
              'You are the only approved administrator while other users exist. Promote another approved user to Administrator before deleting your account.'
            );
          }
        }

        // 6. Personal Data Cleanup (clear family sharing first to uphold CHECK constraints)
        await client.query(
          `UPDATE accounts
              SET visible_to_family = FALSE,
                  shared_family_id = NULL,
                  updated_at = NOW()
            WHERE owner_id = $1 AND scope = 'personal' AND visible_to_family = TRUE`,
          [user.uid]
        );
        await client.query(
          `DELETE FROM accounts WHERE owner_id = $1 AND scope = 'personal'`,
          [user.uid]
        );

        // 7. Family Membership & Conditional Family Deletion / Handover
        await client.query('DELETE FROM family_members WHERE user_id = $1', [user.uid]);
        await client.query(
          'UPDATE users SET family_id = NULL, updated_at = NOW() WHERE uid = $1',
          [user.uid]
        );

        let deletedAnyFamily = false;
        for (const fid of lockedFamilyIds) {
          const remainingRes = await client.query<{ user_id: string }>(
            `SELECT user_id
               FROM family_members
              WHERE family_id = $1
              ORDER BY joined_at ASC, user_id ASC
              LIMIT 1`,
            [fid]
          );

          if (remainingRes.rows.length === 0) {
            // Branch A: No remaining participants -> clear any shared_family_id references and delete family
            await client.query(
              `UPDATE accounts
                  SET visible_to_family = FALSE,
                      shared_family_id = NULL,
                      updated_at = NOW()
                WHERE shared_family_id = $1`,
              [fid]
            );
            await client.query('DELETE FROM families WHERE id = $1', [fid]);
            deletedAnyFamily = true;
          } else {
            // Branch B: Preserve family workspace & reassign ownership to earliest remaining member
            const successorUid = remainingRes.rows[0].user_id;
            await client.query(
              `UPDATE families
                  SET created_by = $1, updated_at = NOW()
                WHERE id = $2 AND created_by = $3`,
              [successorUid, fid, user.uid]
            );
            await client.query(
              `UPDATE accounts
                  SET owner_id = $1, updated_at = NOW()
                WHERE scope = 'family' AND family_id = $2 AND owner_id = $3`,
              [successorUid, fid, user.uid]
            );
            await client.query(
              `UPDATE entries
                  SET owner_id = $1, updated_at = NOW()
                WHERE scope = 'family' AND family_id = $2 AND owner_id = $3`,
              [successorUid, fid, user.uid]
            );
            await client.query(
              `UPDATE entries
                  SET created_by_uid = NULL, updated_at = NOW()
                WHERE scope = 'family' AND family_id = $1 AND created_by_uid = $2`,
              [fid, user.uid]
            );
          }
        }

        // 8. Delete User Row (cascades sessions)
        await client.query('DELETE FROM users WHERE uid = $1', [user.uid]);

        return { deletedFamily: deletedAnyFamily };
      });

      clearSessionCookie(req, res);
      res.json({ ok: true, deletedFamily });
    })
  );

  // ===========================================================================
  // ADMIN USER MANAGEMENT
  // ===========================================================================
  app.patch(
    '/api/admin/users/:uid',
    withAuth(
      async (req, res) => {
        const admin = req.authUser!;
        const targetUid = String(req.params.uid);
        const status = req.body?.status as ApprovalStatus;
        const role = req.body?.role as UserRole;

        if (status !== 'pending' && status !== 'approved' && status !== 'rejected') {
          throw new HttpError(400, 'Invalid approval status.');
        }
        if (role !== 'admin' && role !== 'user') {
          throw new HttpError(400, 'Invalid user role.');
        }
        if (targetUid === admin.uid && (status !== 'approved' || role !== 'admin')) {
          throw new HttpError(400, 'You cannot revoke your own admin privileges.');
        }

        const updated = await pool.query<UserRow>(
          `UPDATE users
              SET status = $1, role = $2, updated_at = NOW()
            WHERE uid = $3
            RETURNING *`,
          [status, role, targetUid]
        );

        if (!updated.rows[0]) {
          throw new HttpError(404, 'User not found.');
        }

        res.json({ user: mapUserRow(updated.rows[0]) });
      },
      { approved: true, admin: true }
    )
  );

  // API 404 fallback
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve built Vite SPA in production
  const staticDir = options.staticDir;
  if (staticDir && fs.existsSync(staticDir)) {
    app.use(
      '/assets',
      express.static(path.join(staticDir, 'assets'), {
        immutable: true,
        maxAge: '1y',
      })
    );
    app.use(express.static(staticDir, { index: false }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // Centralized error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    const bodyErr = err as { type?: string };
    if (bodyErr?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds the maximum permitted size.' });
      return;
    }
    if (bodyErr?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    const pgErr = err as { code?: string; message?: string };
    if (pgErr?.code === '23505') {
      res.status(409).json({ error: 'A record with that unique value already exists.' });
      return;
    }
    if (pgErr?.code === '23514' || pgErr?.code === '22P02') {
      res.status(400).json({ error: 'Invalid input value or constraint violation.' });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Keep reference to requireAuth to avoid unused warning if needed later
  void requireAuth;

  return app;
}
