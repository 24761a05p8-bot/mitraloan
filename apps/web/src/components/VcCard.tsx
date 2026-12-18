import React, { useState } from 'react';
import type { VerifiableCredential } from '@mitraloan/shared';
import { apiClient, shortHash, type VerifyVcResponse } from '../lib/api';
import { AlertTriangleIcon, CheckCircleIcon, ShieldCheckIcon } from './Icons';

interface VcCardProps {
  vc: VerifiableCredential | null;
  title?: string;
  compact?: boolean;
}

export const VcCard: React.FC<VcCardProps> = ({
  vc,
  title = 'Digital Verifiable Credential',
  compact = false,
}) => {
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<VerifyVcResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);

  if (!vc) {
    return (
      <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-base font-semibold text-[#0F294A]">{title}</h3>
          <span className="rounded-full bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#64748B]">
            Not Issued
          </span>
        </div>
        <p className="mt-2 text-sm text-[#64748B]">
          Complete eKYC verification in the Identity &amp; KYC tab to mint a signed Digital Verifiable Credential.
        </p>
      </div>
    );
  }

  const handleVerify = async () => {
    setVerifying(true);
    setError(null);
    try {
      const res = await apiClient.verifyVc(vc);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ECFDF5] text-[#10B981]">
            <ShieldCheckIcon className="h-5 w-5" />
          </span>
          <div>
            <h3 className="font-display text-base font-semibold text-[#0F294A]">{title}</h3>
            <p className="text-xs text-[#64748B]">
              Issuer: <span className="font-mono text-[#0F294A]">{vc.issuer}</span>
            </p>
          </div>
        </div>
        <span className="rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
          W3C Signed Credential
        </span>
      </div>

      <div className={`mt-4 grid gap-3 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
        <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <div className="text-[11px] font-medium text-[#64748B]">Subject DID</div>
          <div className="mt-1 truncate font-mono text-xs font-medium text-[#0F294A]" title={vc.credentialSubject.id}>
            {vc.credentialSubject.id}
          </div>
        </div>
        <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <div className="text-[11px] font-medium text-[#64748B]">Role &amp; KYC Status</div>
          <div className="mt-1 flex items-center gap-2 text-xs font-semibold text-[#0F294A]">
            <span>{vc.credentialSubject.role}</span>
            <span className="text-[#64748B]">·</span>
            <span
              className={
                vc.credentialSubject.kycStatus === 'VERIFIED'
                  ? 'text-[#10B981]'
                  : vc.credentialSubject.kycStatus === 'FAILED'
                    ? 'text-[#EF4444]'
                    : 'text-[#F59E0B]'
              }
            >
              {vc.credentialSubject.kycStatus}
            </span>
          </div>
        </div>
        <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
          <div className="text-[11px] font-medium text-[#64748B]">Cryptographic Signature</div>
          <div className="mt-1 font-mono text-xs text-[#0F294A]">
            {shortHash(vc.proof.proofValue, 14, 10)}
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleVerify}
            disabled={verifying}
            className="inline-flex h-10 items-center gap-2 rounded-[12px] bg-[#1B4B9C] px-4 text-xs font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
          >
            <ShieldCheckIcon className="h-4 w-4" />
            {verifying ? 'Verifying Signature...' : 'Verify Cryptographic Signature'}
          </button>
          <button
            type="button"
            onClick={() => setShowRaw((prev) => !prev)}
            className="inline-flex h-10 items-center rounded-[12px] border border-[#E2E8F0] bg-white px-3.5 text-xs font-medium text-[#0F294A] transition hover:border-[#1B4B9C]"
          >
            {showRaw ? 'Hide VC JSON' : 'Inspect VC JSON'}
          </button>
        </div>

        {result && (
          <div
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
              result.valid
                ? 'bg-[#ECFDF5] text-[#10B981]'
                : 'bg-[#FEF2F2] text-[#EF4444]'
            }`}
          >
            {result.valid ? (
              <>
                <CheckCircleIcon className="h-4 w-4" />
                Cryptographic Signature Valid ({result.role})
              </>
            ) : (
              <>
                <AlertTriangleIcon className="h-4 w-4" />
                {result.reason ?? 'Invalid VC Signature'}
              </>
            )}
          </div>
        )}

        {error && (
          <span className="text-xs font-medium text-[#EF4444]">{error}</span>
        )}
      </div>

      {showRaw && (
        <pre className="mt-4 max-h-56 overflow-auto rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 font-mono text-[11px] text-[#0F294A]">
          {JSON.stringify(vc, null, 2)}
        </pre>
      )}
    </div>
  );
};
