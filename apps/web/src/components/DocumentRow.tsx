import React, { useState } from 'react';
import type { DocumentRecord } from '@mitraloan/shared';
import { apiClient, shortHash } from '../lib/api';
import {
  CheckIcon,
  CopyIcon,
  EyeIcon,
  FileTextIcon,
  ShieldCheckIcon,
} from './Icons';

interface DocumentRowProps {
  token: string;
  doc: DocumentRecord;
  subtitle?: string;
  verifiedStatus?: 'VERIFIED' | 'MISMATCH' | 'PENDING';
  extraActions?: React.ReactNode;
  children?: React.ReactNode;
}

export const DocumentRow: React.FC<DocumentRowProps> = ({
  token,
  doc,
  subtitle,
  verifiedStatus = 'VERIFIED',
  extraActions,
  children,
}) => {
  const [copiedCid, setCopiedCid] = useState(false);
  const [busyMode, setBusyMode] = useState<'VIEW' | 'DOWNLOAD' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCopyCid = async () => {
    try {
      await navigator.clipboard.writeText(doc.cid);
      setCopiedCid(true);
      setTimeout(() => setCopiedCid(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleView = async () => {
    setError(null);
    setBusyMode('VIEW');
    try {
      const { blob } = await apiClient.fetchDocumentBlob(token, doc.cid, false);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open document.');
    } finally {
      setBusyMode(null);
    }
  };

  const handleDownload = async () => {
    setError(null);
    setBusyMode('DOWNLOAD');
    try {
      const { blob, filename } = await apiClient.fetchDocumentBlob(token, doc.cid, true);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || doc.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download document.');
    } finally {
      setBusyMode(null);
    }
  };

  return (
    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-[#E2E8F0] bg-white text-[#1B4B9C]">
            <FileTextIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="truncate font-display text-xs font-semibold text-[#0F294A]">
                {doc.fileName}
              </span>
              {subtitle && (
                <span className="text-[11px] font-normal text-[#64748B]">{subtitle}</span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCid()}
                title={`Copy CID: ${doc.cid}`}
                className="inline-flex items-center gap-1 rounded-full border border-[#E2E8F0] bg-white px-2 py-0.5 font-mono text-[10px] text-[#0F294A] transition hover:border-[#1B4B9C]"
              >
                <span>CID: {shortHash(doc.cid, 10, 6)}</span>
                {copiedCid ? (
                  <CheckIcon className="h-3 w-3 text-[#10B981]" />
                ) : (
                  <CopyIcon className="h-3 w-3 text-[#64748B]" />
                )}
              </button>

              {verifiedStatus === 'VERIFIED' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[10px] font-semibold text-[#065F46]">
                  <ShieldCheckIcon className="h-3 w-3 text-[#10B981]" />
                  SHA-256 Verified
                </span>
              ) : verifiedStatus === 'MISMATCH' ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-semibold text-[#EF4444]">
                  SHA-256 Mismatch
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
                  Pending Check
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyMode !== null}
            onClick={() => void handleView()}
            className="inline-flex items-center gap-1.5 rounded-[10px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:border-[#1B4B9C] hover:text-[#1B4B9C] disabled:opacity-60"
          >
            <EyeIcon className="h-3.5 w-3.5" />
            {busyMode === 'VIEW' ? 'Opening...' : 'View'}
          </button>
          <button
            type="button"
            disabled={busyMode !== null}
            onClick={() => void handleDownload()}
            className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#1B4B9C] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
          >
            {busyMode === 'DOWNLOAD' ? 'Downloading...' : 'Download'}
          </button>
          {extraActions}
        </div>
      </div>

      {error && (
        <div className="mt-2.5 rounded-[8px] border border-[#EF4444]/30 bg-[#FEF2F2] px-3 py-1.5 text-[11px] font-medium text-[#EF4444]">
          {error}
        </div>
      )}

      {children}
    </div>
  );
};
