import React, { useState } from 'react';
import type { DemoUser } from '@mitraloan/shared';
import { CheckIcon, CopyIcon, LogOutIcon } from './Icons';

interface TopNavProps {
  user: DemoUser;
  onSignOut: () => void;
}

function formatDisplayName(user: DemoUser): string {
  const candidate = (user.fullName || user.name || '').trim();
  const legacyMatch = /^Demo\s+([A-Z]+)\s*\((\d+)\)$/i.exec(candidate);
  if (legacyMatch) {
    const roleTitle =
      legacyMatch[1]!.charAt(0).toUpperCase() + legacyMatch[1]!.slice(1).toLowerCase();
    return `${roleTitle} · ${legacyMatch[2]}`;
  }
  if (candidate) return candidate;
  const roleTitle = user.role.charAt(0) + user.role.slice(1).toLowerCase();
  return `${roleTitle} · ${user.phoneNumber.slice(-4)}`;
}

export const TopNav: React.FC<TopNavProps> = ({ user, onSignOut }) => {
  const [copiedDid, setCopiedDid] = useState(false);

  const handleCopyDid = async () => {
    try {
      await navigator.clipboard.writeText(user.did);
      setCopiedDid(true);
      setTimeout(() => setCopiedDid(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  const kycBadgeClass =
    user.kycStatus === 'VERIFIED'
      ? 'bg-[#ECFDF5] text-[#10B981]'
      : user.kycStatus === 'FAILED'
        ? 'bg-[#FEF2F2] text-[#EF4444]'
        : 'bg-[#FFFBEB] text-[#F59E0B]';

  return (
    <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-3.5">
        <div className="flex items-center gap-4">
          <img
            src="/mitraloan-logo.png"
            alt="MitraLoan"
            className="h-9 w-auto object-contain"
          />
          <span className="hidden h-5 w-px bg-[#E2E8F0] sm:inline-block" />
          <span className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-semibold text-[#1B4B9C]">
            {user.role}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleCopyDid}
            title={user.did}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 font-mono text-xs text-[#0F294A] transition hover:border-[#1B4B9C]"
          >
            <span className="max-w-[180px] truncate">{user.did}</span>
            {copiedDid ? (
              <CheckIcon className="h-3.5 w-3.5 text-[#10B981]" />
            ) : (
              <CopyIcon className="h-3.5 w-3.5 text-[#64748B]" />
            )}
          </button>

          <span className={`rounded-full px-3 py-1.5 text-xs font-semibold ${kycBadgeClass}`}>
            KYC: {user.kycStatus}
          </span>

          <span className="hidden text-xs font-medium text-[#64748B] md:inline">
            {formatDisplayName(user)}
          </span>

          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F294A] transition hover:border-[#EF4444] hover:text-[#EF4444]"
          >
            <LogOutIcon className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </header>
  );
};
