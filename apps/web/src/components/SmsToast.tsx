import React, { useState } from 'react';
import { CheckIcon, CopyIcon, ShieldCheckIcon, XIcon } from './Icons';

interface SmsToastProps {
  phoneNumber: string;
  otp: string;
  expiresInSeconds: number;
  onFillOtp: (otp: string) => void;
  onDismiss: () => void;
}

export const SmsToast: React.FC<SmsToastProps> = ({
  phoneNumber,
  otp,
  expiresInSeconds,
  onFillOtp,
  onDismiss,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(otp);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onFillOtp(otp);
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed right-5 top-5 z-50 w-full max-w-sm rounded-[16px] border border-[#E2E8F0] bg-white p-4 shadow-hero"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#ECFDF5] text-[#10B981]">
            <ShieldCheckIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-xs font-semibold text-[#0F294A]">
              MitraLoan Verification Code
            </p>
            <p className="text-[11px] font-medium text-[#64748B]">
              Local SMS Provider Adapter · +91 {phoneNumber}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Close SMS notification"
          className="rounded-lg p-1 text-[#64748B] transition hover:bg-[#F8FAFC] hover:text-[#0F294A]"
        >
          <XIcon className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 flex items-center justify-between rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
        <div>
          <span className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
            6-Digit OTP (TTL {Math.round(expiresInSeconds / 60)}m)
          </span>
          <div className="font-display text-xl font-bold tracking-[0.22em] text-[#0F294A] tabular-nums">
            {otp}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-[10px] border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0F294A] transition hover:border-[#1B4B9C]"
          >
            {copied ? (
              <>
                <CheckIcon className="h-3.5 w-3.5 text-[#10B981]" />
                Copied
              </>
            ) : (
              <>
                <CopyIcon className="h-3.5 w-3.5" />
                Copy
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => onFillOtp(otp)}
            className="rounded-[10px] bg-[#1B4B9C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#153C7E]"
          >
            Auto-Fill
          </button>
        </div>
      </div>
    </div>
  );
};
