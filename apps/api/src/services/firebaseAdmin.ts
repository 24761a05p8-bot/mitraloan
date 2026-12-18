import fs from 'node:fs';
import { cert, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { config } from '../config.js';

const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;
const FIREBASE_APP_NAME = 'mitraloan-auth';

export class FirebaseNotConfiguredError extends Error {
  readonly code = 'FIREBASE_NOT_CONFIGURED';
  constructor(message = 'Firebase Admin service account JSON is not configured.') {
    super(message);
    this.name = 'FirebaseNotConfiguredError';
  }
}

export class FirebaseTokenInvalidError extends Error {
  readonly code = 'INVALID_FIREBASE_TOKEN';
  constructor(message = 'Invalid or expired Firebase ID token.') {
    super(message);
    this.name = 'FirebaseTokenInvalidError';
  }
}

export interface VerifiedFirebasePhoneUser {
  uid: string;
  phoneNumber: string;
}

type TokenVerifierFn = (idToken: string) => Promise<VerifiedFirebasePhoneUser>;
let customVerifierForTests: TokenVerifierFn | null = null;

export function setFirebaseTokenVerifierForTests(fn: TokenVerifierFn | null): void {
  customVerifierForTests = fn;
}

export function normalizeIndianPhoneNumber(rawPhone: string | undefined | null): string | null {
  if (!rawPhone) return null;
  const digits = rawPhone.replace(/\D/g, '');
  if (digits.length === 10 && INDIAN_PHONE_REGEX.test(digits)) {
    return digits;
  }
  if (digits.length === 12 && digits.startsWith('91')) {
    const local = digits.slice(2);
    return INDIAN_PHONE_REGEX.test(local) ? local : null;
  }
  if (digits.length > 10) {
    const tail = digits.slice(-10);
    return INDIAN_PHONE_REGEX.test(tail) ? tail : null;
  }
  return null;
}

export function isFirebaseAdminConfigured(): boolean {
  if (customVerifierForTests) return true;
  return fs.existsSync(config.firebaseServiceAccountPath);
}

function getOrInitFirebaseApp(): App {
  const existing = getApps().find((a) => a.name === FIREBASE_APP_NAME);
  if (existing) return existing;

  const saPath = config.firebaseServiceAccountPath;
  if (!fs.existsSync(saPath)) {
    throw new FirebaseNotConfiguredError(
      `Firebase service account file not found at ${saPath}.`
    );
  }

  const serviceAccount = JSON.parse(fs.readFileSync(saPath, 'utf8')) as ServiceAccount;
  return initializeApp({ credential: cert(serviceAccount) }, FIREBASE_APP_NAME);
}

export async function verifyFirebaseIdToken(
  idToken: string
): Promise<VerifiedFirebasePhoneUser> {
  if (customVerifierForTests) {
    return customVerifierForTests(idToken);
  }

  if (!isFirebaseAdminConfigured()) {
    throw new FirebaseNotConfiguredError();
  }

  const app = getOrInitFirebaseApp();
  try {
    const decoded = await getAuth(app).verifyIdToken(idToken, true);
    const phone = normalizeIndianPhoneNumber(decoded.phone_number);
    if (!phone) {
      throw new FirebaseTokenInvalidError(
        'Firebase token does not contain a valid 10-digit +91 Indian mobile number.'
      );
    }
    return {
      uid: decoded.uid,
      phoneNumber: phone,
    };
  } catch (err) {
    if (err instanceof FirebaseTokenInvalidError || err instanceof FirebaseNotConfiguredError) {
      throw err;
    }
    throw new FirebaseTokenInvalidError(
      err instanceof Error ? err.message : 'Firebase ID token verification failed.'
    );
  }
}
