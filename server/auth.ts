import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import type { DbClient, DbPool } from './db.js';
import {
  DEFAULT_CURRENCY_SYMBOL,
  DEFAULT_REMINDER_DAYS,
  type ApprovalStatus,
  type UserProfile,
  type UserRole,
} from '../src/types/finance.js';

export const SESSION_COOKIE_NAME = 'patrimoine_session';
export const OAUTH_STATE_COOKIE_NAME = 'patrimoine_oauth_state';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export interface UserRow {
  uid: string;
  email: string;
  password_hash: string | null;
  google_sub: string | null;
  display_name: string;
  role: UserRole;
  status: ApprovalStatus;
  family_id: string | null;
  currency_symbol: string;
  default_reminder_days: number;
  created_at: Date | string;
  updated_at: Date | string;
}

export function mapUserRow(row: UserRow): UserProfile {
  return {
    uid: row.uid,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    status: row.status,
    familyId: row.family_id || '',
    currencySymbol: row.currency_symbol || DEFAULT_CURRENCY_SYMBOL,
    defaultReminderDays:
      typeof row.default_reminder_days === 'number'
        ? row.default_reminder_days
        : DEFAULT_REMINDER_DAYS,
    hasPassword: Boolean(row.password_hash),
    hasGoogle: Boolean(row.google_sub),
    createdAt:
      row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    updatedAt:
      row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
  };
}

export function generateServerId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(6).toString('hex')}`;
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt:${salt.toString('hex')}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = Buffer.from(parts[1], 'hex');
  const expected = Buffer.from(parts[2], 'hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, expected.length, { N: 16384, r: 8, p: 1 }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(val);
    } catch {
      cookies[key] = val;
    }
  }
  return cookies;
}

function getFirstForwardedHeader(req: Request, name: string): string {
  const raw = req.get(name);
  if (!raw) return '';
  return raw.split(',')[0]?.trim() || '';
}

export function shouldUseSecureCookies(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  const forwardedProto = getFirstForwardedHeader(req, 'x-forwarded-proto').toLowerCase();
  return req.secure || forwardedProto === 'https';
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookies(req),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookies(req),
    path: '/',
  });
}

export function setOAuthStateCookie(req: Request, res: Response, statePayload: string): void {
  res.cookie(OAUTH_STATE_COOKIE_NAME, statePayload, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookies(req),
    maxAge: OAUTH_STATE_TTL_MS,
    path: '/',
  });
}

export function clearOAuthStateCookie(req: Request, res: Response): void {
  res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookies(req),
    path: '/',
  });
}

export async function createSession(
  db: DbPool | DbClient,
  userId: string
): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [tokenHash, userId, expiresAt]
  );
  return rawToken;
}

export async function rotateUserSessions(client: DbClient, userId: string): Promise<string> {
  await client.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
  return createSession(client, userId);
}

export async function deleteSessionByRawToken(pool: DbPool, rawToken: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(rawToken)]);
}

export async function getAuthenticatedUser(
  pool: DbPool,
  req: Request
): Promise<UserRow | null> {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const res = await pool.query<UserRow>(
    `SELECT u.*
       FROM sessions s
       JOIN users u ON u.uid = s.user_id
      WHERE s.token_hash = $1
        AND s.expires_at > NOW()`,
    [tokenHash]
  );
  return res.rows[0] || null;
}

/**
 * Determines whether a newly registering user should be auto-promoted to Admin.
 * Only the very first user created in the `users` table receives Admin access
 * (serialized with pg_advisory_xact_lock to prevent concurrent signup races).
 */
export async function shouldBootstrapAdmin(client: DbClient): Promise<boolean> {
  await client.query('SELECT pg_advisory_xact_lock(72839104)');
  const countRes = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  return Number(countRes.rows[0]?.count || '0') === 0;
}

export function getGoogleOAuthCredentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

export function isGoogleOAuthConfigured(): boolean {
  return getGoogleOAuthCredentials() !== null;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function getPublicAppUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  const proto = getFirstForwardedHeader(req, 'x-forwarded-proto').toLowerCase() || req.protocol || 'http';
  const host = getFirstForwardedHeader(req, 'x-forwarded-host') || req.get('host') || 'localhost:3001';
  return `${proto}://${host}`;
}
