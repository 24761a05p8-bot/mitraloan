import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  type Auth,
  type ConfirmationResult,
} from 'firebase/auth';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let activeRecaptcha: RecaptchaVerifier | null = null;

export function isFirebaseClientConfigured(): boolean {
  return Boolean(import.meta.env.VITE_FIREBASE_API_KEY?.trim());
}

function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;

  const existing = getApps()[0];
  if (existing) {
    cachedApp = existing;
    cachedAuth = getAuth(existing);
    return cachedAuth;
  }

  cachedApp = initializeApp({
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    appId: import.meta.env.VITE_FIREBASE_APP_ID,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  });
  cachedAuth = getAuth(cachedApp);
  return cachedAuth;
}

export function clearFirebaseRecaptcha(): void {
  if (activeRecaptcha) {
    try {
      activeRecaptcha.clear();
    } catch {
      // ignore cleanup errors if container already unmounted
    }
    activeRecaptcha = null;
  }
}

export async function sendFirebasePhoneOtp(
  tenDigitPhone: string,
  containerId = 'recaptcha-container'
): Promise<ConfirmationResult> {
  const auth = getFirebaseAuth();
  clearFirebaseRecaptcha();

  activeRecaptcha = new RecaptchaVerifier(auth, containerId, {
    size: 'invisible',
  });

  try {
    return await signInWithPhoneNumber(auth, `+91${tenDigitPhone}`, activeRecaptcha);
  } catch (err) {
    clearFirebaseRecaptcha();
    throw err;
  }
}

export function formatFirebaseAuthError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Invalid phone number format. Enter a valid 10-digit +91 mobile number.';
    case 'auth/too-many-requests':
      return 'Too many OTP requests right now. Please wait a minute and try again.';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit Firebase OTP code. Please check the SMS and retry.';
    case 'auth/code-expired':
      return 'Firebase OTP expired. Request a fresh verification code.';
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification failed. Please retry or check authorized domains in Firebase.';
    case 'auth/quota-exceeded':
      return 'Firebase SMS quota exceeded. Switch OTP_PROVIDER=local or try again later.';
    default:
      return err instanceof Error ? err.message : 'Firebase authentication failed.';
  }
}
