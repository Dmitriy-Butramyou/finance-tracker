import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const ADMIN_EMAIL_HASH_SALT = 'patrimoine-eur-admin-v1:';
const BOOTSTRAPPED_ADMIN_EMAIL_HASH =
  'cb1eff43b07f3bd1ecf5149c4a0dc6c621793cff0d6a943b7250013ecb58d7e9';

export async function isBootstrappedAdminEmail(
  email: string | null | undefined
): Promise<boolean> {
  if (!email) return false;
  if (typeof crypto === 'undefined' || !crypto.subtle) return false;
  const normalized = `${ADMIN_EMAIL_HASH_SALT}${email.trim().toLowerCase()}`;
  const encoded = new TextEncoder().encode(normalized);
  const digestBuffer = await crypto.subtle.digest('SHA-256', encoded);
  const hex = Array.from(new Uint8Array(digestBuffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return hex === BOOTSTRAPPED_ADMIN_EMAIL_HASH;
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  code?: string;
}

export function getFriendlyFirestoreError(
  error: unknown,
  fallback = 'The ledger operation could not be completed.'
): string {
  const code = (error as { code?: string })?.code || '';
  if (code === 'permission-denied') {
    return 'Permission denied by Firestore security rules. Please verify your workspace access.';
  }
  if (code === 'not-found') {
    return 'The requested record no longer exists. Please refresh and try again.';
  }
  if (code === 'unavailable') {
    return 'Firestore is temporarily unavailable. Check your connection and try again.';
  }
  if (code === 'failed-precondition') {
    return 'This operation requires an updated index or precondition in Firestore.';
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}

export function logFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): string {
  const code = (error as { code?: string })?.code;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    ...(code ? { code } : {}),
  };
  console.error('Firestore Error:', errInfo);
  return getFriendlyFirestoreError(error);
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const friendly = logFirestoreError(error, operationType, path);
  throw new Error(friendly);
}
