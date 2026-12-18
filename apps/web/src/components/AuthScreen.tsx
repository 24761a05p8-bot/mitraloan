import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ConfirmationResult } from 'firebase/auth';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { ApiError, apiClient } from '../lib/api';
import {
  clearFirebaseRecaptcha,
  formatFirebaseAuthError,
  isFirebaseClientConfigured,
  sendFirebasePhoneOtp,
} from '../lib/firebase';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  ClockIcon,
  CpuIcon,
  DatabaseIcon,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  ShieldCheckIcon,
} from './Icons';
import { SmsToast } from './SmsToast';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: DemoUser) => void;
}

type AuthTab = 'SIGN_IN' | 'CREATE_BORROWER';
type SignInMethod = 'OTP' | 'PASSWORD';

const ROLES: Array<{ value: UserRole; label: string; desc: string }> = [
  { value: 'BORROWER', label: 'Borrower', desc: 'Apply & repay loans' },
  { value: 'LENDER', label: 'Lender', desc: 'Underwrite & disburse' },
  { value: 'ADMIN', label: 'Admin', desc: 'Accounts & ML health' },
  { value: 'AUDITOR', label: 'Auditor', desc: 'Verify ledger & IPFS' },
];

const QUICK_ACCESS_ACCOUNTS: Array<{ phone: string; role: UserRole; label: string; name: string }> = [
  { phone: '9000000001', role: 'BORROWER', label: 'Borrower', name: 'Aarav Sharma' },
  { phone: '9000000002', role: 'LENDER', label: 'Lender', name: 'Priya Nair' },
  { phone: '9000000003', role: 'ADMIN', label: 'Admin', name: 'Vikram Deshmukh' },
  { phone: '9000000004', role: 'AUDITOR', label: 'Auditor', name: 'Ananya Iyer' },
];

const PAN_REGEX = /^[A-Z]{3}[PCHABGJLFT][A-Z][0-9]{4}[A-Z]$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,40}$/;

function isAtLeast18Client(dob: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const birth = new Date(Date.UTC(year, month - 1, day));
  if (
    birth.getUTCFullYear() !== year ||
    birth.getUTCMonth() !== month - 1 ||
    birth.getUTCDate() !== day
  ) {
    return false;
  }
  const now = new Date();
  let age = now.getUTCFullYear() - year;
  const refMonth = now.getUTCMonth() + 1;
  const refDay = now.getUTCDate();
  if (refMonth < month || (refMonth === month && refDay < day)) {
    age -= 1;
  }
  return age >= 18 && age <= 120;
}

function maskPanPreview(raw: string): string {
  const norm = raw.trim().toUpperCase();
  if (!PAN_REGEX.test(norm)) return 'XXXXX----X';
  return `XXXXX${norm.slice(5)}`;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const firebaseEnabled = isFirebaseClientConfigured();

  const [authTab, setAuthTab] = useState<AuthTab>('SIGN_IN');
  const [signInMethod, setSignInMethod] = useState<SignInMethod>('OTP');

  // Existing Sign-In (OTP) state
  const [step, setStep] = useState<'PHONE' | 'OTP'>('PHONE');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [role, setRole] = useState<UserRole>('BORROWER');
  const [displayName, setDisplayName] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);

  // Existing Sign-In (Password) state
  const [loginUsername, setLoginUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  // Create Borrower Account (3-Step Wizard) state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [fullName, setFullName] = useState('');
  const [dob, setDob] = useState('');
  const [email, setEmail] = useState('');
  const [signupPhone, setSignupPhone] = useState('');
  const [address, setAddress] = useState('');
  const [pan, setPan] = useState('');
  const [signupUsername, setSignupUsername] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [wizardOtpDigits, setWizardOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [onboardingSession, setOnboardingSession] = useState<{
    token: string;
    user: DemoUser;
    maskedPan: string;
  } | null>(null);
  const [kycStepStatus, setKycStepStatus] = useState<'IDLE' | 'VERIFYING' | 'ISSUED' | 'FAILED'>('IDLE');
  const [kycStepMessage, setKycStepMessage] = useState<string | null>(null);
  const [kycVerifiedUser, setKycVerifiedUser] = useState<DemoUser | null>(null);

  // Shared OTP / Firebase / UI state
  const [secondsLeft, setSecondsLeft] = useState(300);
  const [resendSecondsLeft, setResendSecondsLeft] = useState(0);
  const [attemptsLeft, setAttemptsLeft] = useState(3);
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [smsPayload, setSmsPayload] = useState<{
    phoneNumber: string;
    otp: string;
    expiresInSeconds: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [quickSwitching, setQuickSwitching] = useState<UserRole | null>(null);
  const [showQuickBar, setShowQuickBar] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const wizardOtpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const hasActiveExpiry =
    ((authTab === 'SIGN_IN' && signInMethod === 'OTP' && step === 'OTP') ||
      (authTab === 'CREATE_BORROWER' && wizardStep === 2)) &&
    secondsLeft > 0;
  const hasActiveResendCooldown =
    ((authTab === 'SIGN_IN' && signInMethod === 'OTP' && step === 'OTP') ||
      (authTab === 'CREATE_BORROWER' && wizardStep === 2)) &&
    resendSecondsLeft > 0;

  useEffect(() => {
    if (!hasActiveExpiry) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveExpiry]);

  useEffect(() => {
    if (!hasActiveResendCooldown) return;
    const timer = setInterval(() => {
      setResendSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [hasActiveResendCooldown]);

  useEffect(() => {
    return () => {
      clearFirebaseRecaptcha();
    };
  }, []);

  const formatCountdown = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handleSwitchAuthTab = (tab: AuthTab) => {
    setAuthTab(tab);
    setError(null);
    setSmsPayload(null);
    clearFirebaseRecaptcha();
    setConfirmationResult(null);
  };

  // --- Sign In: OTP flow ---
  const handleRequestOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    const cleaned = phoneNumber.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleaned)) {
      setError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }

    setLoading(true);
    try {
      if (firebaseEnabled) {
        const confirmation = await sendFirebasePhoneOtp(cleaned, 'recaptcha-container');
        setConfirmationResult(confirmation);
        setPhoneNumber(cleaned);
        setStep('OTP');
        setOtpDigits(['', '', '', '', '', '']);
        setSecondsLeft(300);
        setResendSecondsLeft(30);
        setAttemptsLeft(3);
        setSmsPayload(null);
      } else {
        const res = await apiClient.requestOtp(cleaned);
        setConfirmationResult(null);
        setPhoneNumber(cleaned);
        setStep('OTP');
        setOtpDigits(['', '', '', '', '', '']);
        setSecondsLeft(res.expiresInSeconds || 300);
        setResendSecondsLeft(30);
        setAttemptsLeft(3);
        if (res.demoOtp) {
          setSmsPayload({
            phoneNumber: cleaned,
            otp: res.demoOtp,
            expiresInSeconds: res.expiresInSeconds || 300,
          });
        } else {
          setSmsPayload(null);
        }
      }
      setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
    } catch (err) {
      setError(
        firebaseEnabled
          ? formatFirebaseAuthError(err)
          : err instanceof Error
            ? err.message
            : 'Failed to send verification code.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    const code = otpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter all 6 OTP digits.');
      return;
    }

    setLoading(true);
    try {
      if (firebaseEnabled && confirmationResult) {
        const credential = await confirmationResult.confirm(code);
        const idToken = await credential.user.getIdToken();
        const res = await apiClient.firebaseLogin(
          idToken,
          role,
          displayName.trim() || undefined
        );
        clearFirebaseRecaptcha();
        setSmsPayload(null);
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiClient.verifyOtp(
          phoneNumber,
          code,
          role,
          displayName.trim() || undefined
        );
        setSmsPayload(null);
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAttemptsLeft((prev) => Math.max(0, prev - 1));
      }
      setError(
        firebaseEnabled && !(err instanceof ApiError)
          ? formatFirebaseAuthError(err)
          : err instanceof Error
            ? err.message
            : 'OTP verification failed.'
      );
    } finally {
      setLoading(false);
    }
  };

  // --- Sign In: Password flow ---
  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!loginUsername.trim() || !loginPassword) {
      setError('Enter both your username and password.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiClient.passwordLogin(loginUsername.trim(), loginPassword);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickSwitch = async (target: { phone: string; role: UserRole }) => {
    setError(null);
    setQuickSwitching(target.role);
    try {
      const otpRes = await apiClient.requestOtp(target.phone);
      const code = otpRes.demoOtp;
      if (!code) {
        throw new Error(
          'Instant access is unavailable when live SMS is active. Enter your mobile number above to receive an SMS OTP.'
        );
      }
      const authRes = await apiClient.verifyOtp(target.phone, code, target.role);
      setSmsPayload(null);
      onAuthenticated(authRes.token, authRes.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setQuickSwitching(null);
    }
  };

  // --- Create Borrower Account: Step 1 -> Step 2 ---
  const validateStep1 = (): string | null => {
    if (fullName.trim().length < 2) return 'Enter your full legal name (at least 2 characters).';
    if (!isAtLeast18Client(dob)) return 'You must be at least 18 years old to open a borrower account.';
    if (!EMAIL_REGEX.test(email.trim())) return 'Enter a valid email address.';
    const cleanedPhone = signupPhone.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleanedPhone)) {
      return 'Enter a valid 10-digit Indian mobile number starting with 6–9.';
    }
    if (address.trim().length < 6) return 'Enter your full residential address.';
    if (!PAN_REGEX.test(pan.trim().toUpperCase())) {
      return 'Enter a valid 10-character Indian PAN (e.g. ABCPK1234K, 4th letter in PCHABGJLFT).';
    }
    if (!USERNAME_REGEX.test(signupUsername.trim())) {
      return 'Username must be 3–40 characters (letters, numbers, dots, underscores, or hyphens).';
    }
    if (signupPassword.length < 8) return 'Password must be at least 8 characters long.';
    return null;
  };

  const requestWizardOtp = async (cleanedPhone: string) => {
    if (firebaseEnabled) {
      const confirmation = await sendFirebasePhoneOtp(cleanedPhone, 'recaptcha-container');
      setConfirmationResult(confirmation);
      setSecondsLeft(300);
      setResendSecondsLeft(30);
      setAttemptsLeft(3);
      setSmsPayload(null);
    } else {
      const res = await apiClient.requestOtp(cleanedPhone);
      setConfirmationResult(null);
      setSecondsLeft(res.expiresInSeconds || 300);
      setResendSecondsLeft(30);
      setAttemptsLeft(3);
      if (res.demoOtp) {
        setSmsPayload({
          phoneNumber: cleanedPhone,
          otp: res.demoOtp,
          expiresInSeconds: res.expiresInSeconds || 300,
        });
      } else {
        setSmsPayload(null);
      }
    }
  };

  const handleWizardStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const validationErr = validateStep1();
    if (validationErr) {
      setError(validationErr);
      return;
    }

    const cleanedPhone = signupPhone.replace(/\D/g, '');
    setLoading(true);
    try {
      const avail = await apiClient.checkAvailability({
        username: signupUsername.trim(),
        phoneNumber: cleanedPhone,
        email: email.trim(),
      });
      if (!avail.available) {
        const msgs: string[] = [];
        if (avail.conflicts.phoneNumber) msgs.push('mobile number');
        if (avail.conflicts.username) msgs.push('username');
        if (avail.conflicts.email) msgs.push('email address');
        setError(`An account with this ${msgs.join(', ')} already exists. Sign in instead.`);
        return;
      }

      setSignupPhone(cleanedPhone);
      setPan(pan.trim().toUpperCase());
      await requestWizardOtp(cleanedPhone);
      setWizardOtpDigits(['', '', '', '', '', '']);
      setWizardStep(2);
      setTimeout(() => wizardOtpRefs.current[0]?.focus(), 50);
    } catch (err) {
      setError(
        firebaseEnabled
          ? formatFirebaseAuthError(err)
          : err instanceof Error
            ? err.message
            : 'Unable to send mobile verification code.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleWizardResendOtp = async () => {
    setError(null);
    setLoading(true);
    try {
      await requestWizardOtp(signupPhone.replace(/\D/g, ''));
      setWizardOtpDigits(['', '', '', '', '', '']);
      setTimeout(() => wizardOtpRefs.current[0]?.focus(), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend verification code.');
    } finally {
      setLoading(false);
    }
  };

  // --- Create Borrower Account: Step 3 KYC + VC Issuance ---
  const runStep3KycAndIdentity = useCallback(
    async (sessionToken: string, normalizedPan: string, applicantName: string) => {
      setKycStepStatus('VERIFYING');
      setKycStepMessage('Verifying PAN details and issuing your Ed25519 Digital Identity credential...');
      setError(null);
      try {
        const res = await apiClient.verifyOnboardingKyc(sessionToken, normalizedPan, applicantName);
        if (!res.verified || !res.user) {
          setKycStepStatus('FAILED');
          setKycStepMessage(res.reason ?? 'PAN verification could not be completed.');
          return;
        }
        setKycVerifiedUser(res.user);
        setKycStepStatus('ISSUED');
        setKycStepMessage('PAN verified and signed Digital Identity issued. Opening your workspace...');
        setTimeout(() => {
          onAuthenticated(sessionToken, res.user);
        }, 900);
      } catch (err) {
        setKycStepStatus('FAILED');
        setKycStepMessage(
          err instanceof Error ? err.message : 'PAN & KYC verification failed. Please retry.'
        );
      }
    },
    [onAuthenticated]
  );

  // --- Create Borrower Account: Step 2 -> Step 3 ---
  const handleWizardStep2Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const code = wizardOtpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter all 6 verification code digits.');
      return;
    }

    setLoading(true);
    try {
      let authToken: string;
      if (firebaseEnabled && confirmationResult) {
        const credential = await confirmationResult.confirm(code);
        const idToken = await credential.user.getIdToken();
        const authRes = await apiClient.firebaseLogin(idToken, 'BORROWER', fullName.trim());
        clearFirebaseRecaptcha();
        authToken = authRes.token;
      } else {
        const authRes = await apiClient.verifyOtp(
          signupPhone,
          code,
          'BORROWER',
          fullName.trim()
        );
        authToken = authRes.token;
      }

      setSmsPayload(null);

      const normalizedPan = pan.trim().toUpperCase();
      const regRes = await apiClient.registerBorrower(authToken, {
        fullName: fullName.trim(),
        dob: dob.trim(),
        email: email.trim(),
        address: address.trim(),
        pan: normalizedPan,
        username: signupUsername.trim(),
        password: signupPassword,
      });

      setOnboardingSession({
        token: authToken,
        user: regRes.user,
        maskedPan: regRes.maskedPan,
      });
      setWizardStep(3);
      void runStep3KycAndIdentity(authToken, normalizedPan, fullName.trim());
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAttemptsLeft((prev) => Math.max(0, prev - 1));
      }
      setError(
        firebaseEnabled && !(err instanceof ApiError)
          ? formatFirebaseAuthError(err)
          : err instanceof Error
            ? err.message
            : 'Verification failed. Please check the code and try again.'
      );
    } finally {
      setLoading(false);
    }
  };

  // --- Shared 6-Box OTP Helpers ---
  const createDigitChangeHandler =
    (
      digits: string[],
      setDigits: React.Dispatch<React.SetStateAction<string[]>>,
      refs: React.MutableRefObject<Array<HTMLInputElement | null>>
    ) =>
    (index: number, raw: string) => {
      const digitsOnly = raw.replace(/\D/g, '');
      if (!digitsOnly) {
        const next = [...digits];
        next[index] = '';
        setDigits(next);
        return;
      }
      if (digitsOnly.length > 1) {
        const split = digitsOnly.slice(0, 6).split('');
        const next = ['', '', '', '', '', ''];
        split.forEach((d, idx) => {
          next[idx] = d;
        });
        setDigits(next);
        refs.current[Math.min(5, split.length - 1)]?.focus();
        return;
      }
      const next = [...digits];
      next[index] = digitsOnly;
      setDigits(next);
      if (index < 5) {
        refs.current[index + 1]?.focus();
      }
    };

  const createKeyDownHandler =
    (
      digits: string[],
      refs: React.MutableRefObject<Array<HTMLInputElement | null>>
    ) =>
    (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Backspace' && !digits[index] && index > 0) {
        refs.current[index - 1]?.focus();
      }
    };

  const createPasteHandler =
    (
      setDigits: React.Dispatch<React.SetStateAction<string[]>>,
      refs: React.MutableRefObject<Array<HTMLInputElement | null>>
    ) =>
    (e: React.ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
      if (!pasted) return;
      e.preventDefault();
      const next = ['', '', '', '', '', ''];
      pasted.split('').forEach((d, idx) => {
        next[idx] = d;
      });
      setDigits(next);
      refs.current[Math.min(5, pasted.length - 1)]?.focus();
    };

  const renderOtpBoxes = (
    digits: string[],
    setDigits: React.Dispatch<React.SetStateAction<string[]>>,
    refs: React.MutableRefObject<Array<HTMLInputElement | null>>
  ) => (
    <div className="mt-2.5 grid grid-cols-6 gap-2.5">
      {digits.map((digit, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          type="text"
          inputMode="numeric"
          maxLength={6}
          value={digit}
          onChange={(e) => createDigitChangeHandler(digits, setDigits, refs)(idx, e.target.value)}
          onKeyDown={(e) => createKeyDownHandler(digits, refs)(idx, e)}
          onPaste={createPasteHandler(setDigits, refs)}
          aria-label={`OTP digit ${idx + 1}`}
          className="h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white text-center font-display text-lg font-bold text-[#0F294A] outline-none transition tabular-nums focus:border-[#1B4B9C] focus:ring-2 focus:ring-[#1B4B9C]/15"
        />
      ))}
    </div>
  );

  const stepLabel =
    authTab === 'CREATE_BORROWER'
      ? `Step ${wizardStep} of 3`
      : signInMethod === 'PASSWORD'
        ? 'Account Login'
        : step === 'PHONE'
          ? 'Step 1 of 2'
          : 'Step 2 of 2';

  return (
    <>
      <div id="recaptcha-container" className="hidden" />
      {smsPayload && (
        <SmsToast
          phoneNumber={smsPayload.phoneNumber}
          otp={smsPayload.otp}
          expiresInSeconds={smsPayload.expiresInSeconds}
          onFillOtp={(code) => {
            const digits = code.split('').slice(0, 6);
            if (authTab === 'CREATE_BORROWER') {
              setWizardOtpDigits(digits);
            } else {
              setOtpDigits(digits);
            }
          }}
          onDismiss={() => setSmsPayload(null)}
        />
      )}

      <div className="min-h-screen w-full bg-[#F8FAFC] lg:grid lg:grid-cols-12">
        {/* Left Deep Navy Showcase */}
        <aside className="flex flex-col justify-between bg-[#0F294A] px-8 py-10 text-white lg:col-span-5 lg:px-12 lg:py-14">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-medium text-[#ECFDF5]">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" />
              MitraLoan · Trust &amp; Credit Infrastructure
            </div>

            <h1 className="mt-6 font-display text-3xl font-bold leading-tight tracking-tight text-white">
              <span>Mitra</span>
              <span className="text-[#10B981]">Loan</span>
            </h1>
            <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-300">
              Transparent, identity-verified, and cryptographically auditable micro-lending powered by explainable AI, EVM smart contracts, and IPFS CIDv1 storage.
            </p>

            <div className="mt-10 space-y-4">
              <div className="flex items-start gap-3.5 rounded-[16px] border border-white/10 bg-white/5 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#10B981]/20 text-[#10B981]">
                  <ShieldCheckIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">
                    Verified Digital Identity Credentials
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Ed25519-signed DIDs with PAN verification, salted hashing, and masked-only storage.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 rounded-[16px] border border-white/10 bg-white/5 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#10B981]/20 text-[#10B981]">
                  <CpuIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">
                    Explainable ML Credit Risk Engine
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Calibrated Logistic Regression + IsolationForest anomaly detection with additive attribution.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 rounded-[16px] border border-white/10 bg-white/5 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#10B981]/20 text-[#10B981]">
                  <LockIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">
                    Smart Contract Escrow &amp; Guardrails
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    On-chain RBAC and strict lifecycle state machine enforcing custom Solidity reverts.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 rounded-[16px] border border-white/10 bg-white/5 p-4">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#10B981]/20 text-[#10B981]">
                  <DatabaseIcon className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">
                    IPFS CIDv1 Integrity &amp; Audit
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-300">
                    SHA-256 byte-verified document storage plus immutable Event #1 tamper detection.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-10 border-t border-white/10 pt-5 text-xs text-slate-400">
            {firebaseEnabled
              ? 'Firebase Phone Auth active · Cryptographic Identity & On-Chain Audit Enabled.'
              : 'SMS Verification active · Masked PAN storage & Ed25519 Digital Identity.'}
          </div>
        </aside>

        {/* Right Auth Card */}
        <main className="flex items-center justify-center px-6 py-10 lg:col-span-7 lg:px-12">
          <div className="w-full max-w-xl rounded-[16px] border border-[#E2E8F0] bg-white p-8 shadow-hero">
            <div className="flex items-center justify-between gap-2">
              <img
                src="/mitraloan-logo.png"
                alt="MitraLoan"
                className="h-11 w-auto object-contain"
              />
              <div className="flex items-center gap-2">
                <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-[11px] font-medium text-[#64748B]">
                  {firebaseEnabled ? 'Firebase Phone Auth' : 'SMS Verification'}
                </span>
                <span className="rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
                  {stepLabel}
                </span>
              </div>
            </div>

            {/* Mode Switch Tabs */}
            <div className="mt-6 grid grid-cols-2 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-1">
              <button
                type="button"
                onClick={() => handleSwitchAuthTab('SIGN_IN')}
                className={`rounded-[9px] py-2.5 font-display text-xs font-semibold transition ${
                  authTab === 'SIGN_IN'
                    ? 'bg-white text-[#0F294A] shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F294A]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => handleSwitchAuthTab('CREATE_BORROWER')}
                className={`rounded-[9px] py-2.5 font-display text-xs font-semibold transition ${
                  authTab === 'CREATE_BORROWER'
                    ? 'bg-white text-[#0F294A] shadow-sm'
                    : 'text-[#64748B] hover:text-[#0F294A]'
                }`}
              >
                Create Borrower Account
              </button>
            </div>

            {error && (
              <div className="mt-5 flex items-start gap-2.5 rounded-[12px] border border-[#EF4444]/30 bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#EF4444]">
                <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* ================= TAB 1: SIGN IN ================= */}
            {authTab === 'SIGN_IN' && (
              <>
                <div className="mt-5 flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-[22px] font-semibold leading-[28px] text-[#0F294A]">
                      {signInMethod === 'PASSWORD'
                        ? 'Sign in with Username'
                        : step === 'PHONE'
                          ? 'Sign in with Mobile Number'
                          : 'Verify 6-Digit Code'}
                    </h2>
                    <p className="mt-1 text-sm text-[#64748B]">
                      {signInMethod === 'PASSWORD'
                        ? 'Use the username and password created during borrower onboarding.'
                        : step === 'PHONE'
                          ? 'Enter your 10-digit Indian mobile number to receive a one-time verification code.'
                          : `Enter the verification code dispatched to +91 ${phoneNumber}.`}
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex gap-4 border-b border-[#E2E8F0] text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => {
                      setSignInMethod('OTP');
                      setError(null);
                    }}
                    className={`border-b-2 pb-2 transition ${
                      signInMethod === 'OTP'
                        ? 'border-[#1B4B9C] text-[#1B4B9C]'
                        : 'border-transparent text-[#64748B] hover:text-[#0F294A]'
                    }`}
                  >
                    Mobile OTP
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSignInMethod('PASSWORD');
                      setError(null);
                    }}
                    className={`border-b-2 pb-2 transition ${
                      signInMethod === 'PASSWORD'
                        ? 'border-[#1B4B9C] text-[#1B4B9C]'
                        : 'border-transparent text-[#64748B] hover:text-[#0F294A]'
                    }`}
                  >
                    Username &amp; Password
                  </button>
                </div>

                {signInMethod === 'PASSWORD' ? (
                  <form onSubmit={handlePasswordLogin} className="mt-5 space-y-4">
                    <div>
                      <label className="block text-xs font-medium text-[#0F294A]">Username</label>
                      <input
                        type="text"
                        autoComplete="username"
                        value={loginUsername}
                        onChange={(e) => setLoginUsername(e.target.value)}
                        placeholder="e.g. aarav.sharma"
                        className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none transition focus:border-[#1B4B9C] focus:ring-2 focus:ring-[#1B4B9C]/15 placeholder:text-[#64748B]"
                        required
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#0F294A]">Password</label>
                      <div className="relative mt-2">
                        <input
                          type={showLoginPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={loginPassword}
                          onChange={(e) => setLoginPassword(e.target.value)}
                          placeholder="Enter your password"
                          className="h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 pr-11 text-sm text-[#0F294A] outline-none transition focus:border-[#1B4B9C] focus:ring-2 focus:ring-[#1B4B9C]/15 placeholder:text-[#64748B]"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowLoginPassword((prev) => !prev)}
                          aria-label="Toggle password visibility"
                          className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F294A]"
                        >
                          {showLoginPassword ? (
                            <EyeOffIcon className="h-4 w-4" />
                          ) : (
                            <EyeIcon className="h-4 w-4" />
                          )}
                        </button>
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                    >
                      {loading ? 'Signing In...' : 'Sign In'}
                    </button>
                  </form>
                ) : step === 'PHONE' ? (
                  <form onSubmit={handleRequestOtp} className="mt-5 space-y-5">
                    <div>
                      <label className="block text-xs font-medium text-[#0F294A]">
                        10-Digit Mobile Number
                      </label>
                      <div className="mt-2 flex h-[52px] items-center overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-white focus-within:border-[#1B4B9C] focus-within:ring-2 focus-within:ring-[#1B4B9C]/15">
                        <span className="flex h-full items-center border-r border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-sm font-semibold text-[#0F294A] tabular-nums">
                          +91
                        </span>
                        <input
                          type="tel"
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={10}
                          value={phoneNumber}
                          onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          placeholder="Enter 10-digit mobile number"
                          className="h-full w-full px-4 text-sm font-medium text-[#0F294A] outline-none tabular-nums placeholder:text-[#64748B]"
                          required
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#0F294A]">
                        Participant Role
                      </label>
                      <div className="mt-2 grid grid-cols-2 gap-2.5">
                        {ROLES.map((item) => {
                          const active = role === item.value;
                          return (
                            <button
                              key={item.value}
                              type="button"
                              onClick={() => setRole(item.value)}
                              className={`rounded-[12px] border px-3.5 py-2.5 text-left transition ${
                                active
                                  ? 'border-[#1B4B9C] bg-[#1B4B9C]/5'
                                  : 'border-[#E2E8F0] bg-white hover:border-[#64748B]'
                              }`}
                            >
                              <div className="font-display text-xs font-semibold text-[#0F294A]">
                                {item.label}
                              </div>
                              <div className="text-[11px] text-[#64748B]">{item.desc}</div>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#0F294A]">
                        Display Name{' '}
                        <span className="font-normal text-[#64748B]">(optional for new accounts)</span>
                      </label>
                      <input
                        type="text"
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="e.g. Priya Textiles Micro-Unit"
                        className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none transition focus:border-[#1B4B9C] focus:ring-2 focus:ring-[#1B4B9C]/15 placeholder:text-[#64748B]"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                    >
                      {loading ? 'Sending Verification Code...' : 'Send Verification Code'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="mt-5 space-y-5">
                    <div>
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="text-[#0F294A]">6-Digit Verification Code</span>
                        <span className="inline-flex items-center gap-1 text-[#64748B] tabular-nums">
                          <ClockIcon className="h-3.5 w-3.5" />
                          {formatCountdown(secondsLeft)}
                        </span>
                      </div>

                      {renderOtpBoxes(otpDigits, setOtpDigits, otpInputRefs)}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-medium tabular-nums ${
                            attemptsLeft <= 1 ? 'text-[#EF4444]' : 'text-[#64748B]'
                          }`}
                        >
                          {firebaseEnabled
                            ? `Role: ${role}`
                            : `Attempts remaining: ${attemptsLeft} / 3`}
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => handleRequestOtp()}
                            disabled={loading || resendSecondsLeft > 0}
                            className="font-semibold text-[#1B4B9C] hover:underline disabled:text-[#64748B] disabled:no-underline"
                          >
                            {resendSecondsLeft > 0
                              ? `Resend in ${resendSecondsLeft}s`
                              : 'Resend Code'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              clearFirebaseRecaptcha();
                              setConfirmationResult(null);
                              setStep('PHONE');
                              setError(null);
                            }}
                            className="font-medium text-[#64748B] hover:text-[#0F294A]"
                          >
                            Change Number
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading || secondsLeft === 0 || (!firebaseEnabled && attemptsLeft === 0)}
                      className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                    >
                      {loading ? 'Verifying & Signing In...' : 'Verify & Sign In'}
                    </button>
                  </form>
                )}

                {!firebaseEnabled && (
                  <div className="mt-7 border-t border-[#E2E8F0] pt-4">
                    <button
                      type="button"
                      onClick={() => setShowQuickBar((prev) => !prev)}
                      className="flex w-full items-center justify-between text-xs font-medium text-[#64748B] hover:text-[#0F294A]"
                    >
                      <span>Quick Role Access</span>
                      <span>{showQuickBar ? 'Hide' : 'Show'}</span>
                    </button>

                    {showQuickBar && (
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {QUICK_ACCESS_ACCOUNTS.map((acct) => (
                          <button
                            key={acct.phone}
                            type="button"
                            disabled={quickSwitching !== null}
                            onClick={() => handleQuickSwitch(acct)}
                            className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 text-left transition hover:border-[#1B4B9C] disabled:opacity-60"
                          >
                            <div className="font-display text-xs font-semibold text-[#0F294A]">
                              {quickSwitching === acct.role ? 'Signing in...' : acct.label}
                            </div>
                            <div className="truncate text-[11px] text-[#64748B]">{acct.name}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* ================= TAB 2: CREATE BORROWER ACCOUNT (3-STEP WIZARD) ================= */}
            {authTab === 'CREATE_BORROWER' && (
              <div className="mt-5">
                {/* 3-Step Progress Bar */}
                <div className="grid grid-cols-3 gap-2.5">
                  {[
                    { num: 1, title: 'Your details' },
                    { num: 2, title: 'Mobile verification' },
                    { num: 3, title: 'PAN & Digital ID' },
                  ].map((s) => {
                    const active = wizardStep === s.num;
                    const done = wizardStep > s.num || (s.num === 3 && kycStepStatus === 'ISSUED');
                    return (
                      <div
                        key={s.num}
                        className={`rounded-[12px] border px-3 py-2 text-left transition ${
                          done
                            ? 'border-[#10B981]/40 bg-[#ECFDF5]'
                            : active
                              ? 'border-[#1B4B9C] bg-[#1B4B9C]/5'
                              : 'border-[#E2E8F0] bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold tabular-nums ${
                              done
                                ? 'bg-[#10B981] text-white'
                                : active
                                  ? 'bg-[#1B4B9C] text-white'
                                  : 'bg-[#E2E8F0] text-[#64748B]'
                            }`}
                          >
                            {done ? '✓' : s.num}
                          </span>
                          <span className="truncate font-display text-[11px] font-semibold text-[#0F294A]">
                            {s.title}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* STEP 1 OF 3: YOUR DETAILS */}
                {wizardStep === 1 && (
                  <form onSubmit={handleWizardStep1Submit} className="mt-5 space-y-4">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#0F294A]">
                        Your details
                      </h2>
                      <p className="mt-0.5 text-xs text-[#64748B]">
                        Complete your personal details and sign-in credentials. Only masked PAN and salted hashes are persisted.
                      </p>
                    </div>

                    <div className="grid gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-[#0F294A]">Full name</label>
                        <input
                          type="text"
                          value={fullName}
                          onChange={(e) => setFullName(e.target.value)}
                          placeholder="e.g. Rohan Kulkarni"
                          className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#0F294A]">
                          Date of birth <span className="font-normal text-[#64748B]">(18+)</span>
                        </label>
                        <input
                          type="date"
                          value={dob}
                          onChange={(e) => setDob(e.target.value)}
                          className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#0F294A]">Email address</label>
                        <input
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="rohan@example.in"
                          className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                          required
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-[#0F294A]">
                          Mobile number
                        </label>
                        <div className="mt-1.5 flex h-11 items-center overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-white focus-within:border-[#1B4B9C]">
                          <span className="flex h-full items-center border-r border-[#E2E8F0] bg-[#F8FAFC] px-3 text-xs font-semibold text-[#0F294A] tabular-nums">
                            +91
                          </span>
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={10}
                            value={signupPhone}
                            onChange={(e) =>
                              setSignupPhone(e.target.value.replace(/\D/g, '').slice(0, 10))
                            }
                            placeholder="9876543210"
                            className="h-full w-full px-3 text-sm text-[#0F294A] outline-none tabular-nums"
                            required
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-[#0F294A]">
                        Residential address
                      </label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        placeholder="House/Flat, Street, City, State, PIN"
                        className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                        required
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-medium text-[#0F294A]">
                          PAN number
                        </label>
                        <span className="text-[11px] text-[#64748B]">
                          Stored as <code className="font-mono text-[#0F294A]">{maskPanPreview(pan)}</code> + salted hash
                        </span>
                      </div>
                      <input
                        type="text"
                        maxLength={10}
                        value={pan}
                        onChange={(e) =>
                          setPan(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))
                        }
                        placeholder="ABCPK1234K"
                        className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 font-mono text-sm uppercase tracking-wider text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                        required
                      />
                    </div>

                    <div className="border-t border-[#E2E8F0] pt-4">
                      <div className="text-xs font-semibold text-[#0F294A]">Sign-in details</div>
                      <div className="mt-2.5 grid gap-3.5 sm:grid-cols-2">
                        <div>
                          <label className="block text-xs font-medium text-[#0F294A]">Username</label>
                          <input
                            type="text"
                            autoComplete="username"
                            value={signupUsername}
                            onChange={(e) => setSignupUsername(e.target.value.trim())}
                            placeholder="rohan.kulkarni"
                            className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                            required
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-[#0F294A]">
                            Password <span className="font-normal text-[#64748B]">(8+ chars)</span>
                          </label>
                          <div className="relative mt-1.5">
                            <input
                              type={showSignupPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              value={signupPassword}
                              onChange={(e) => setSignupPassword(e.target.value)}
                              placeholder="Min. 8 characters"
                              className="h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 pr-10 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                              required
                            />
                            <button
                              type="button"
                              onClick={() => setShowSignupPassword((prev) => !prev)}
                              aria-label="Toggle password visibility"
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#0F294A]"
                            >
                              {showSignupPassword ? (
                                <EyeOffIcon className="h-4 w-4" />
                              ) : (
                                <EyeIcon className="h-4 w-4" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                    >
                      {loading ? 'Sending Verification Code...' : 'Continue to Mobile Verification'}
                    </button>
                  </form>
                )}

                {/* STEP 2 OF 3: MOBILE VERIFICATION */}
                {wizardStep === 2 && (
                  <form onSubmit={handleWizardStep2Submit} className="mt-5 space-y-5">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#0F294A]">
                        Mobile verification
                      </h2>
                      <p className="mt-1 text-xs text-[#64748B]">
                        Enter the 6-digit verification code sent to{' '}
                        <span className="font-semibold text-[#0F294A] tabular-nums">
                          +91 {signupPhone}
                        </span>
                        .
                      </p>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs font-medium">
                        <span className="text-[#0F294A]">6-Digit Verification Code</span>
                        <span className="inline-flex items-center gap-1 text-[#64748B] tabular-nums">
                          <ClockIcon className="h-3.5 w-3.5" />
                          {formatCountdown(secondsLeft)}
                        </span>
                      </div>

                      {renderOtpBoxes(wizardOtpDigits, setWizardOtpDigits, wizardOtpRefs)}

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-medium tabular-nums ${
                            attemptsLeft <= 1 ? 'text-[#EF4444]' : 'text-[#64748B]'
                          }`}
                        >
                          {firebaseEnabled
                            ? 'Account role: BORROWER'
                            : `Attempts remaining: ${attemptsLeft} / 3`}
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void handleWizardResendOtp()}
                            disabled={loading || resendSecondsLeft > 0}
                            className="font-semibold text-[#1B4B9C] hover:underline disabled:text-[#64748B] disabled:no-underline"
                          >
                            {resendSecondsLeft > 0
                              ? `Resend in ${resendSecondsLeft}s`
                              : 'Resend Code'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              clearFirebaseRecaptcha();
                              setConfirmationResult(null);
                              setWizardStep(1);
                              setError(null);
                            }}
                            className="font-medium text-[#64748B] hover:text-[#0F294A]"
                          >
                            Edit Details
                          </button>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading || secondsLeft === 0 || (!firebaseEnabled && attemptsLeft === 0)}
                      className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                    >
                      {loading ? 'Verifying Mobile & Saving Profile...' : 'Verify Mobile & Continue'}
                    </button>
                  </form>
                )}

                {/* STEP 3 OF 3: PAN & KYC VERIFICATION + DIGITAL IDENTITY */}
                {wizardStep === 3 && (
                  <div className="mt-5 space-y-5">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-[#0F294A]">
                        PAN &amp; KYC verification
                      </h2>
                      <p className="mt-1 text-xs text-[#64748B]">
                        Completing KYC verification and issuing your signed Ed25519 Digital Identity credential.
                      </p>
                    </div>

                    <div className="space-y-2.5 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">Mobile verification</span>
                        <span className="inline-flex items-center gap-1 font-semibold text-[#10B981]">
                          <CheckCircleIcon className="h-3.5 w-3.5" />
                          Verified (+91 {signupPhone})
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">Masked PAN stored</span>
                        <span className="font-mono font-semibold text-[#0F294A]">
                          {onboardingSession?.maskedPan ?? maskPanPreview(pan)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">Account code</span>
                        <span className="font-mono font-semibold text-[#1B4B9C]">
                          {kycVerifiedUser?.accountCode ?? onboardingSession?.user.accountCode ?? 'Assigning...'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">KYC status</span>
                        <span
                          className={`font-semibold ${
                            kycStepStatus === 'ISSUED'
                              ? 'text-[#10B981]'
                              : kycStepStatus === 'FAILED'
                                ? 'text-[#EF4444]'
                                : 'text-[#F59E0B]'
                          }`}
                        >
                          {kycStepStatus === 'ISSUED'
                            ? 'KYC Verified'
                            : kycStepStatus === 'FAILED'
                              ? 'Verification Failed'
                              : 'Verifying...'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-[#64748B]">Digital Identity</span>
                        <span
                          className={`font-semibold ${
                            kycStepStatus === 'ISSUED' ? 'text-[#10B981]' : 'text-[#64748B]'
                          }`}
                        >
                          {kycStepStatus === 'ISSUED' ? 'Identity Issued' : 'Issuing Ed25519 VC...'}
                        </span>
                      </div>
                    </div>

                    {kycStepMessage && (
                      <div
                        className={`rounded-[12px] border p-3.5 text-xs font-medium ${
                          kycStepStatus === 'ISSUED'
                            ? 'border-[#10B981]/30 bg-[#ECFDF5] text-[#0F294A]'
                            : kycStepStatus === 'FAILED'
                              ? 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#EF4444]'
                              : 'border-[#1B4B9C]/25 bg-[#1B4B9C]/5 text-[#0F294A]'
                        }`}
                      >
                        {kycStepMessage}
                      </div>
                    )}

                    {kycStepStatus === 'FAILED' && onboardingSession && (
                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => {
                            setWizardStep(1);
                            setKycStepStatus('IDLE');
                            setKycStepMessage(null);
                            setError(null);
                          }}
                          className="h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white font-display text-sm font-semibold text-[#0F294A] transition hover:border-[#1B4B9C]"
                        >
                          Edit PAN / Name
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runStep3KycAndIdentity(
                              onboardingSession.token,
                              pan.trim().toUpperCase(),
                              fullName.trim()
                            )
                          }
                          className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E]"
                        >
                          Retry Verification
                        </button>
                      </div>
                    )}

                    {kycStepStatus === 'ISSUED' && onboardingSession && kycVerifiedUser && (
                      <button
                        type="button"
                        onClick={() => onAuthenticated(onboardingSession.token, kycVerifiedUser)}
                        className="h-[52px] w-full rounded-[12px] bg-[#10B981] font-display text-sm font-semibold text-white transition hover:bg-[#0EA472]"
                      >
                        Enter Borrower Workspace
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </main>
      </div>
    </>
  );
};

export { ClockIcon };
