import React, { useEffect, useRef, useState } from 'react';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { ApiError, apiClient } from '../lib/api';
import {
  AlertTriangleIcon,
  ClockIcon,
  CpuIcon,
  DatabaseIcon,
  LockIcon,
  ShieldCheckIcon,
} from './Icons';
import { SmsToast } from './SmsToast';

interface AuthScreenProps {
  onAuthenticated: (token: string, user: DemoUser) => void;
}

const ROLES: Array<{ value: UserRole; label: string; desc: string }> = [
  { value: 'BORROWER', label: 'Borrower', desc: 'Apply & repay loans' },
  { value: 'LENDER', label: 'Lender', desc: 'Underwrite & disburse' },
  { value: 'ADMIN', label: 'Admin', desc: 'Registry & ML health' },
  { value: 'AUDITOR', label: 'Auditor', desc: 'Verify ledger & IPFS' },
];

const JUDGE_ACCOUNTS: Array<{ phone: string; role: UserRole; label: string }> = [
  { phone: '9000000001', role: 'BORROWER', label: 'Borrower' },
  { phone: '9000000002', role: 'LENDER', label: 'Lender' },
  { phone: '9000000003', role: 'ADMIN', label: 'Admin' },
  { phone: '9000000004', role: 'AUDITOR', label: 'Auditor' },
];

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const [step, setStep] = useState<'PHONE' | 'OTP'>('PHONE');
  const [phoneNumber, setPhoneNumber] = useState('9000000001');
  const [role, setRole] = useState<UserRole>('BORROWER');
  const [displayName, setDisplayName] = useState('');
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [secondsLeft, setSecondsLeft] = useState(300);
  const [attemptsLeft, setAttemptsLeft] = useState(3);
  const [smsPayload, setSmsPayload] = useState<{
    phoneNumber: string;
    otp: string;
    expiresInSeconds: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [quickSwitching, setQuickSwitching] = useState<UserRole | null>(null);
  const [showJudgeBar, setShowJudgeBar] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (step !== 'OTP' || secondsLeft <= 0) return;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [step, secondsLeft]);

  const formatCountdown = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handleRequestOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError(null);
    const cleaned = phoneNumber.replace(/\D/g, '');
    if (!/^[6-9]\d{9}$/.test(cleaned)) {
      setError('Enter a valid 10-digit Indian demo mobile number starting with 6–9.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient.requestOtp(cleaned);
      setPhoneNumber(cleaned);
      setStep('OTP');
      setOtpDigits(['', '', '', '', '', '']);
      setSecondsLeft(res.expiresInSeconds || 300);
      setAttemptsLeft(3);
      if (res.demoOtp) {
        setSmsPayload({
          phoneNumber: cleaned,
          otp: res.demoOtp,
          expiresInSeconds: res.expiresInSeconds || 300,
        });
      }
      setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.');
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
      const res = await apiClient.verifyOtp(
        phoneNumber,
        code,
        role,
        displayName.trim() || undefined
      );
      setSmsPayload(null);
      onAuthenticated(res.token, res.user);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAttemptsLeft((prev) => Math.max(0, prev - 1));
      }
      setError(err instanceof Error ? err.message : 'OTP verification failed.');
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
        throw new Error('Demo OTP unavailable from local SMS adapter.');
      }
      const authRes = await apiClient.verifyOtp(target.phone, code, target.role);
      setSmsPayload(null);
      onAuthenticated(authRes.token, authRes.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick switch failed.');
    } finally {
      setQuickSwitching(null);
    }
  };

  const handleDigitChange = (index: number, raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '');
    if (!digitsOnly) {
      const next = [...otpDigits];
      next[index] = '';
      setOtpDigits(next);
      return;
    }

    if (digitsOnly.length > 1) {
      const split = digitsOnly.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      split.forEach((d, idx) => {
        next[idx] = d;
      });
      setOtpDigits(next);
      const focusIdx = Math.min(5, split.length - 1);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }

    const next = [...otpDigits];
    next[index] = digitsOnly;
    setOtpDigits(next);
    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleDigitKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    pasted.split('').forEach((d, idx) => {
      next[idx] = d;
    });
    setOtpDigits(next);
    otpInputRefs.current[Math.min(5, pasted.length - 1)]?.focus();
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] lg:grid lg:grid-cols-12">
      {smsPayload && (
        <SmsToast
          phoneNumber={smsPayload.phoneNumber}
          otp={smsPayload.otp}
          expiresInSeconds={smsPayload.expiresInSeconds}
          onFillOtp={(code) => setOtpDigits(code.split('').slice(0, 6))}
          onDismiss={() => setSmsPayload(null)}
        />
      )}

      {/* Left Deep Navy Showcase */}
      <aside className="flex flex-col justify-between bg-[#0F294A] px-8 py-10 text-white lg:col-span-5 lg:px-12 lg:py-14">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-medium text-[#ECFDF5]">
            <span className="h-2 w-2 rounded-full bg-[#10B981]" />
            FinChain Forge 2K26 · Local-First Trust Stack
          </div>

          <h1 className="mt-6 font-display text-3xl font-bold leading-tight tracking-tight text-white">
            <span>Mitra</span>
            <span className="text-[#10B981]">Loan</span>
          </h1>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-slate-300">
            Transparent, identity-verified, and cryptographically auditable micro-lending powered by explainable AI, Hardhat EVM smart contracts, and IPFS CIDv1 storage.
          </p>

          <div className="mt-10 space-y-4">
            <div className="flex items-start gap-3.5 rounded-[16px] border border-white/10 bg-white/5 p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#10B981]/20 text-[#10B981]">
                <ShieldCheckIcon className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-display text-sm font-semibold text-white">
                  Real Ed25519 Verifiable Credentials
                </h2>
                <p className="mt-0.5 text-xs text-slate-300">
                  Cryptographically signed DIDs with strict PII blocking and synthetic KYC tokens.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3.5 rounded-[16px] border border-white/10 bg-white/5 p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#10B981]/20 text-[#10B981]">
                <CpuIcon className="h-5 w-5" />
              </span>
              <div>
                <h2 className="font-display text-sm font-semibold text-white">
                  Trained ML Credit Risk Engine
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
                  Hardhat Smart Contract Escrow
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
                  SHA-256 byte-verified document storage plus live Event #1 tamper detection.
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-10 border-t border-white/10 pt-5 text-xs text-slate-400">
          Simulated Hackathon Environment — Synthetic Data Only. Zero real bank, PAN, or Aadhaar collection.
        </div>
      </aside>

      {/* Right Auth Card */}
      <main className="flex items-center justify-center px-6 py-10 lg:col-span-7 lg:px-12">
        <div className="w-full max-w-lg rounded-[16px] border border-[#E2E8F0] bg-white p-8 shadow-hero">
          <div className="flex items-center justify-between">
            <img
              src="/mitraloan-logo.png"
              alt="MitraLoan"
              className="h-11 w-auto object-contain"
            />
            <span className="rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
              {step === 'PHONE' ? 'Step 1 of 2' : 'Step 2 of 2'}
            </span>
          </div>

          <h2 className="mt-6 font-display text-[22px] font-semibold leading-[28px] text-[#0F294A]">
            {step === 'PHONE' ? 'Sign in with Demo Mobile' : 'Verify 6-Digit Code'}
          </h2>
          <p className="mt-1.5 text-sm text-[#64748B]">
            {step === 'PHONE'
              ? 'Enter any 10-digit synthetic Indian mobile number to receive a one-time code.'
              : `Enter the verification code dispatched to +91 ${phoneNumber}.`}
          </p>

          {error && (
            <div className="mt-5 flex items-start gap-2.5 rounded-[12px] border border-[#EF4444]/30 bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#EF4444]">
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {step === 'PHONE' ? (
            <form onSubmit={handleRequestOtp} className="mt-6 space-y-5">
              <div>
                <label className="block text-xs font-medium text-[#0F294A]">
                  10-Digit Demo Mobile Number
                </label>
                <div className="mt-2 flex h-[52px] items-center overflow-hidden rounded-[12px] border border-[#E2E8F0] bg-white focus-within:border-[#1B4B9C] focus-within:ring-2 focus-within:ring-[#1B4B9C]/15">
                  <span className="flex h-full items-center border-r border-[#E2E8F0] bg-[#F8FAFC] px-3.5 text-sm font-semibold text-[#0F294A] tabular-nums">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="9000000001"
                    className="h-full w-full px-4 text-sm font-medium text-[#0F294A] outline-none tabular-nums placeholder:text-[#64748B]"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0F294A]">
                  Participant Role (for new registrations)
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
                  Display Name <span className="font-normal text-[#64748B]">(optional for new accounts)</span>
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
            <form onSubmit={handleVerifyOtp} className="mt-6 space-y-5">
              <div>
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-[#0F294A]">6-Digit Verification Code</span>
                  <span className="inline-flex items-center gap-1 text-[#64748B] tabular-nums">
                    <ClockIcon className="h-3.5 w-3.5" />
                    {formatCountdown(secondsLeft)}
                  </span>
                </div>

                <div className="mt-2.5 grid grid-cols-6 gap-2.5">
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={digit}
                      onChange={(e) => handleDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                      onPaste={handleOtpPaste}
                      aria-label={`OTP digit ${idx + 1}`}
                      className="h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white text-center font-display text-lg font-bold text-[#0F294A] outline-none transition tabular-nums focus:border-[#1B4B9C] focus:ring-2 focus:ring-[#1B4B9C]/15"
                    />
                  ))}
                </div>

                <div className="mt-3 flex items-center justify-between text-xs">
                  <span
                    className={`font-medium tabular-nums ${
                      attemptsLeft <= 1 ? 'text-[#EF4444]' : 'text-[#64748B]'
                    }`}
                  >
                    Attempts remaining: {attemptsLeft} / 3
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleRequestOtp()}
                      disabled={loading}
                      className="font-semibold text-[#1B4B9C] hover:underline"
                    >
                      Resend Code
                    </button>
                    <button
                      type="button"
                      onClick={() => {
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
                disabled={loading || secondsLeft === 0 || attemptsLeft === 0}
                className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
              >
                {loading ? 'Verifying & Signing In...' : 'Verify & Sign In'}
              </button>
            </form>
          )}

          {/* Discreet Collapsible Judge Quick-Switch */}
          <div className="mt-7 border-t border-[#E2E8F0] pt-4">
            <button
              type="button"
              onClick={() => setShowJudgeBar((prev) => !prev)}
              className="flex w-full items-center justify-between text-xs font-medium text-[#64748B] hover:text-[#0F294A]"
            >
              <span>Judge Quick-Switch (Seeded Accounts)</span>
              <span>{showJudgeBar ? 'Hide' : 'Show'}</span>
            </button>

            {showJudgeBar && (
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {JUDGE_ACCOUNTS.map((acct) => (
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
                    <div className="text-[11px] text-[#64748B] tabular-nums">{acct.phone}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};

/* Keep ClockIcon imported via Icons.tsx */
export { ClockIcon };
