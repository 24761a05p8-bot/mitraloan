import React, { useState } from 'react';
import type { VerifiableCredential } from '@mitraloan/shared';
import { apiClient, type VerifyVcResponse } from '../lib/api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CheckIcon,
  CopyIcon,
  ShieldCheckIcon,
} from './Icons';

interface VcCardProps {
  vc: VerifiableCredential | null;
  title?: string;
  compact?: boolean;
  holderName?: string | null;
  maskedPan?: string | null;
  kycLabel?: string | null;
}

function formatIssuedDate(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatHolderName(raw?: string | null): string {
  if (!raw) return 'Account Holder';
  const legacyMatch = /^Demo\s+([A-Z]+)\s*\((\d+)\)$/i.exec(raw.trim());
  if (legacyMatch) {
    const role = legacyMatch[1]!.charAt(0).toUpperCase() + legacyMatch[1]!.slice(1).toLowerCase();
    return `${role} · ${legacyMatch[2]}`;
  }
  return raw;
}

export const VcCard: React.FC<VcCardProps> = ({
  vc,
  title = 'Digital Identity Credential',
  compact = false,
  holderName,
  maskedPan,
  kycLabel,
}) => {
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<VerifyVcResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedDid, setCopiedDid] = useState(false);

  if (!vc) {
    return (
      <div className="overflow-hidden rounded-[16px] border border-[#E2E8F0] bg-white">
        <div className="flex items-center justify-between gap-3 bg-[#0F294A] px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-white/95 p-1">
              <img
                src="/mitraloan-logo.png"
                alt="MitraLoan"
                className="h-full w-full object-contain"
              />
            </span>
            <div>
              <h3 className="font-display text-sm font-semibold tracking-tight text-white">
                {title}
              </h3>
              <p className="text-[11px] text-slate-300">MitraLoan Trust Authority</p>
            </div>
          </div>
          <span className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold text-slate-200">
            Pending KYC
          </span>
        </div>
        <div className="p-6">
          <p className="text-sm text-[#64748B]">
            Complete PAN verification above to issue your signed Ed25519 Digital Identity Credential.
          </p>
        </div>
      </div>
    );
  }

  const resolvedKycStatus = vc.credentialSubject.kycStatus;
  const resolvedMaskedPan = maskedPan ?? vc.credentialSubject.syntheticPanRef ?? 'Not Verified';
  const resolvedKycLabel =
    kycLabel ??
    (resolvedKycStatus === 'VERIFIED'
      ? 'Verified · Name Match'
      : resolvedKycStatus === 'FAILED'
        ? 'Verification Failed'
        : 'Pending Verification');

  const headerPillClass =
    resolvedKycStatus === 'VERIFIED'
      ? 'bg-[#10B981] text-white'
      : resolvedKycStatus === 'FAILED'
        ? 'bg-[#EF4444] text-white'
        : 'bg-[#F59E0B] text-white';

  const headerPillText =
    resolvedKycStatus === 'VERIFIED'
      ? 'KYC Verified'
      : resolvedKycStatus === 'FAILED'
        ? 'KYC Failed'
        : 'KYC Pending';

  const handleCopyDid = async () => {
    try {
      await navigator.clipboard.writeText(vc.credentialSubject.id);
      setCopiedDid(true);
      setTimeout(() => setCopiedDid(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setError(null);
    try {
      const res = await apiClient.verifyVc(vc);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signature verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-[16px] border border-[#E2E8F0] bg-white shadow-sm">
      {/* Deep Navy Header Band */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0F294A] px-6 py-4 text-white">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-white p-1.5 shadow-sm">
            <img
              src="/mitraloan-logo.png"
              alt="MitraLoan"
              className="h-full w-full object-contain"
            />
          </span>
          <div>
            <h3 className="font-display text-base font-semibold leading-tight text-white">
              {title}
            </h3>
            <p className="mt-0.5 text-[11px] font-medium text-slate-300">
              MitraLoan · {vc.credentialSubject.role} Identity
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${headerPillClass}`}
        >
          <ShieldCheckIcon className="h-3.5 w-3.5" />
          {headerPillText}
        </span>
      </div>

      {/* Pure White Card Body */}
      <div className="p-6">
        <div className={`grid gap-4 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-4'}`}>
          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
              Holder Name
            </div>
            <div className="mt-1 font-display text-sm font-semibold text-[#0F294A]">
              {formatHolderName(holderName)}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
              Masked PAN
            </div>
            <div className="mt-1 font-mono text-sm font-semibold tracking-wider text-[#0F294A]">
              {resolvedMaskedPan}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
              eKYC Status
            </div>
            <div
              className={`mt-1 text-sm font-semibold ${
                resolvedKycStatus === 'VERIFIED'
                  ? 'text-[#065F46]'
                  : resolvedKycStatus === 'FAILED'
                    ? 'text-[#EF4444]'
                    : 'text-[#B45309]'
              }`}
            >
              {resolvedKycLabel}
            </div>
          </div>

          <div>
            <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
              Issued Date
            </div>
            <div className="mt-1 text-sm font-medium text-[#0F294A] tabular-nums">
              {formatIssuedDate(vc.issuanceDate)}
            </div>
          </div>
        </div>

        {/* Decentralized ID (DID) Row */}
        <div className="mt-5">
          <div className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
            Decentralized ID (DID)
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-3 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5">
            <span
              className="truncate font-mono text-xs font-medium text-[#0F294A]"
              title={vc.credentialSubject.id}
            >
              {vc.credentialSubject.id}
            </span>
            <button
              type="button"
              onClick={() => void handleCopyDid()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-[8px] border border-[#E2E8F0] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F294A] transition hover:border-[#1B4B9C]"
            >
              {copiedDid ? (
                <>
                  <CheckIcon className="h-3.5 w-3.5 text-[#10B981]" />
                  Copied
                </>
              ) : (
                <>
                  <CopyIcon className="h-3.5 w-3.5 text-[#64748B]" />
                  Copy
                </>
              )}
            </button>
          </div>
        </div>

        {/* Footer: Verify Ed25519 Signature */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4">
          {result?.valid ? (
            <span className="inline-flex h-10 items-center gap-2 rounded-full bg-[#ECFDF5] px-4 text-xs font-semibold text-[#065F46]">
              <CheckCircleIcon className="h-4 w-4 text-[#10B981]" />
              Ed25519 Signature Valid
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void handleVerify()}
              disabled={verifying}
              className="inline-flex h-10 items-center gap-2 rounded-[12px] bg-[#1B4B9C] px-4 font-display text-xs font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
            >
              <ShieldCheckIcon className="h-4 w-4" />
              {verifying ? 'Verifying Signature...' : 'Verify Ed25519 Signature'}
            </button>
          )}

          {result && !result.valid && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEF2F2] px-3.5 py-1.5 text-xs font-semibold text-[#EF4444]">
              <AlertTriangleIcon className="h-4 w-4" />
              {result.reason ?? 'Invalid Ed25519 Signature'}
            </span>
          )}

          {error && <span className="text-xs font-medium text-[#EF4444]">{error}</span>}
        </div>
      </div>
    </div>
  );
};
