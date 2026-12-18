import React, { useCallback, useEffect, useState } from 'react';
import type { AdminAccountRecord, DemoUser, UserRole } from '@mitraloan/shared';
import {
  apiClient,
  type HealthResponse,
  type MlModelInfoResponse,
} from '../lib/api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CpuIcon,
  DatabaseIcon,
  RefreshIcon,
} from './Icons';
import { VcCard } from './VcCard';

interface AdminWorkspaceProps {
  token: string;
  user: DemoUser;
}

type AdminTab = 'ACCOUNTS' | 'HEALTH';

function rolePillClass(role: UserRole): string {
  switch (role) {
    case 'ADMIN':
      return 'bg-[#0F294A] text-white';
    case 'LENDER':
      return 'bg-[#1B4B9C]/10 text-[#1B4B9C]';
    case 'AUDITOR':
      return 'bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F294A]';
    case 'BORROWER':
    default:
      return 'bg-[#ECFDF5] text-[#10B981]';
  }
}

function statusPillClass(status: AdminAccountRecord['accountStatus']): string {
  switch (status) {
    case 'ACTIVE':
      return 'bg-[#ECFDF5] text-[#10B981]';
    case 'PENDING':
      return 'bg-[#FFFBEB] text-[#F59E0B]';
    case 'REVOKED':
      return 'bg-[#FEF2F2] text-[#EF4444]';
  }
}

function formatAccountDisplayName(raw?: string | null): string {
  const val = (raw ?? '').trim();
  const legacyMatch = /^Demo\s+([A-Z]+)\s*\((\d+)\)$/i.exec(val);
  if (legacyMatch) {
    const roleTitle =
      legacyMatch[1]!.charAt(0).toUpperCase() + legacyMatch[1]!.slice(1).toLowerCase();
    return `${roleTitle} · ${legacyMatch[2]}`;
  }
  return val || 'Account Holder';
}

export const AdminWorkspace: React.FC<AdminWorkspaceProps> = ({ token, user }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('ACCOUNTS');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [mlInfo, setMlInfo] = useState<MlModelInfoResponse | null>(null);
  const [accounts, setAccounts] = useState<AdminAccountRecord[]>([]);
  const [updatingAccountId, setUpdatingAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [accountsRes, healthRes, mlRes] = await Promise.all([
        apiClient.listAdminAccounts(token),
        apiClient.health(),
        apiClient.getMlModelInfo(),
      ]);

      setAccounts(accountsRes.accounts);
      setHealth(healthRes);
      setMlInfo(mlRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin console data.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const handleToggleAccountStatus = async (acct: AdminAccountRecord) => {
    if (acct.id === user.id) return;
    const nextStatus = acct.accountStatus === 'REVOKED' ? 'ACTIVE' : 'REVOKED';
    setError(null);
    setUpdatingAccountId(acct.id);
    try {
      const res = await apiClient.updateAdminAccountStatus(token, acct.id, nextStatus);
      setAccounts((prev) =>
        prev.map((row) => (row.id === acct.id ? res.account : row))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account status.');
    } finally {
      setUpdatingAccountId(null);
    }
  };

  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'ACCOUNTS', label: 'Accounts' },
    { id: 'HEALTH', label: 'System & ML Health' },
  ];

  return (
    <div className="space-y-6">
      <nav className="rounded-t-[16px] border-b border-[#E2E8F0] bg-white px-6">
        <div className="flex flex-wrap gap-6">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`border-b-2 py-3.5 font-display text-sm transition ${
                  active
                    ? 'border-[#1B4B9C] font-semibold text-[#0F294A]'
                    : 'border-transparent font-medium text-[#64748B] hover:text-[#0F294A]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {error && (
        <div className="flex items-center gap-2 rounded-[12px] border border-[#EF4444]/30 bg-[#FEF2F2] p-4 text-xs font-medium text-[#EF4444]">
          <AlertTriangleIcon className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* TAB 1: ACCOUNTS */}
      {activeTab === 'ACCOUNTS' && (
        <div className="space-y-6">
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F294A]">
                  Accounts ({accounts.length})
                </h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  Manage participant roles, identity verification status, sign-in methods, and account access.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadAdminData()}
                className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F294A] transition hover:border-[#1B4B9C]"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    <th className="pb-3 pr-4">ACCOUNT</th>
                    <th className="pb-3 pr-4">ROLE</th>
                    <th className="pb-3 pr-4">VERIFICATION</th>
                    <th className="pb-3 pr-4">SIGN-IN</th>
                    <th className="pb-3 pr-4">STATUS</th>
                    <th className="pb-3 text-right">ACTION</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {accounts.map((acct) => {
                    const isSelf = acct.id === user.id;
                    const isRevoked = acct.accountStatus === 'REVOKED';
                    const isBusy = updatingAccountId === acct.id;

                    const panStatusText = acct.panVerified
                      ? acct.kycStatus === 'VERIFIED'
                        ? 'PAN ✓ verified · KYC verified'
                        : 'PAN ✓ verified · KYC pending'
                      : acct.kycStatus === 'FAILED'
                        ? 'PAN pending · KYC failed'
                        : 'PAN pending · KYC pending';

                    return (
                      <tr key={acct.id} className="align-top transition hover:bg-[#F8FAFC]/60">
                        <td className="py-3.5 pr-4">
                          <div className="font-display text-sm font-semibold text-[#0F294A]">
                            {formatAccountDisplayName(acct.fullName || acct.name)}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B]">
                            <span className="font-mono font-semibold text-[#1B4B9C]">
                              {acct.accountCode}
                            </span>
                            {acct.username && <span>@{acct.username}</span>}
                            {acct.email && <span>{acct.email}</span>}
                          </div>
                        </td>

                        <td className="py-3.5 pr-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${rolePillClass(acct.role)}`}
                          >
                            {acct.role}
                          </span>
                        </td>

                        <td className="py-3.5 pr-4">
                          <div className="space-y-0.5 text-[11px] leading-snug">
                            <div
                              className={
                                acct.mobileVerified ? 'font-medium text-[#10B981]' : 'text-[#64748B]'
                              }
                            >
                              {acct.mobileVerified ? 'Mobile ✓ verified' : 'Mobile pending'}
                            </div>
                            <div
                              className={
                                acct.panVerified && acct.kycStatus === 'VERIFIED'
                                  ? 'font-medium text-[#0F294A]'
                                  : 'text-[#64748B]'
                              }
                            >
                              {panStatusText}
                            </div>
                            <div
                              className={
                                acct.hasVc ? 'font-medium text-[#1B4B9C]' : 'text-[#64748B]'
                              }
                            >
                              {acct.hasVc ? 'Digital Identity issued' : 'Digital Identity pending'}
                            </div>
                          </div>
                        </td>

                        <td className="py-3.5 pr-4 font-medium text-[#0F294A]">
                          {acct.signInMethod}
                        </td>

                        <td className="py-3.5 pr-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusPillClass(acct.accountStatus)}`}
                          >
                            {acct.accountStatus}
                          </span>
                        </td>

                        <td className="py-3.5 text-right">
                          <button
                            type="button"
                            disabled={isSelf || isBusy}
                            onClick={() => void handleToggleAccountStatus(acct)}
                            title={
                              isSelf
                                ? 'Cannot deactivate the currently signed-in admin account'
                                : undefined
                            }
                            className={`rounded-[10px] border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 ${
                              isRevoked
                                ? 'border-[#10B981]/40 bg-[#ECFDF5] text-[#10B981] hover:bg-[#10B981] hover:text-white'
                                : 'border-[#EF4444]/40 bg-white text-[#EF4444] hover:bg-[#FEF2F2]'
                            }`}
                          >
                            {isBusy
                              ? 'Updating...'
                              : isRevoked
                                ? 'Reactivate'
                                : 'Deactivate'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {!loading && accounts.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[#64748B]">
                        No accounts registered yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <VcCard
            vc={user.vc}
            title="Digital Identity Credential"
            holderName={formatAccountDisplayName(user.fullName || user.name)}
            maskedPan={user.maskedPan ?? user.syntheticPanRef}
          />
        </div>
      )}

      {/* TAB 2: SYSTEM & ML HEALTH */}
      {activeTab === 'HEALTH' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                title: 'API Gateway (:4000)',
                ok: health?.status === 'ok',
                detail: health ? `SQLite: ${health.services.sqlite ? 'Active' : 'Offline'}` : 'Checking...',
              },
              {
                title: 'Hardhat EVM (:8545)',
                ok: Boolean(health?.services.hardhat),
                detail: health?.services.hardhat ? 'chainId 31337 reachable' : 'Offline / Fallback mode',
              },
              {
                title: 'ML Scoring (:8001)',
                ok: Boolean(health?.services.ml),
                detail: health?.services.ml ? 'FastAPI model loaded' : 'Using deterministic fallback',
              },
              {
                title: 'IPFS Storage',
                ok: true,
                detail: `Mode: ${health?.services.ipfsMode ?? 'CHECKING'}`,
              },
            ].map((svc) => (
              <div key={svc.title} className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold text-[#0F294A]">
                    {svc.title}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      svc.ok ? 'bg-[#ECFDF5] text-[#10B981]' : 'bg-[#FFFBEB] text-[#F59E0B]'
                    }`}
                  >
                    <CheckCircleIcon className="h-3 w-3" />
                    {svc.ok ? 'HEALTHY' : 'DEGRADED'}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#64748B]">{svc.detail}</p>
              </div>
            ))}
          </div>

          {health?.providers && (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold text-[#0F294A]">
                    SMS Verification Provider
                  </span>
                  <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#10B981]">
                    {health.providers.otp.toUpperCase()}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#64748B]">
                  Active SMS adapter:{' '}
                  <span className="font-mono text-[#0F294A]">{health.providers.smsAdapter}</span> ·
                  Firebase Admin:{' '}
                  <span className="font-semibold">
                    {health.providers.firebaseAdmin ? 'Configured' : 'Standby'}
                  </span>
                </p>
              </div>

              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold text-[#0F294A]">
                    PAN Verification / eKYC Provider
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      health.providers.liveKyc
                        ? 'bg-[#ECFDF5] text-[#10B981]'
                        : 'bg-[#F8FAFC] text-[#1B4B9C]'
                    }`}
                  >
                    {health.providers.liveKyc ? 'LIVE PAN API' : 'STANDARD KYC'}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#64748B]">
                  Active KYC adapter:{' '}
                  <span className="font-mono text-[#0F294A]">{health.providers.kycAdapter}</span>
                </p>
              </div>
            </div>
          )}

          {mlInfo && (
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#F8FAFC] text-[#1B4B9C]">
                    <CpuIcon className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#0F294A]">
                      {mlInfo.modelName} (v{mlInfo.modelVersion})
                    </h3>
                    <p className="text-xs text-[#64748B]">
                      Training Set: {mlInfo.datasetSize ?? '2,500'} records · Strictly non-protected features
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
                  <DatabaseIcon className="h-3.5 w-3.5" />
                  Protected Attrs Excluded: {mlInfo.protectedAttributesExcluded.join(', ')}
                </span>
              </div>

              {mlInfo.cvMetrics && Object.keys(mlInfo.cvMetrics).length > 0 && (
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {[
                    { label: '5-Fold CV ROC-AUC', value: mlInfo.cvMetrics.rocAuc },
                    {
                      label: '5-Fold Weighted F1',
                      value: mlInfo.cvMetrics.weightedF1 ?? mlInfo.cvMetrics.f1Weighted,
                    },
                    { label: '5-Fold Brier Score', value: mlInfo.cvMetrics.brierScore },
                  ]
                    .filter((item) => typeof item.value === 'number')
                    .map((item) => (
                      <div
                        key={item.label}
                        className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5"
                      >
                        <div className="text-[11px] font-medium uppercase text-[#64748B]">
                          {item.label}
                        </div>
                        <div className="mt-1 font-display text-xl font-bold text-[#0F294A] tabular-nums">
                          {Number(item.value).toFixed(4)}
                        </div>
                      </div>
                    ))}
                </div>
              )}

              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <div className="text-xs font-semibold text-[#0F294A]">
                    Active Underwriting Features ({mlInfo.featureNames.length})
                  </div>
                  <ul className="mt-2 flex flex-wrap gap-1.5">
                    {mlInfo.featureNames.map((f) => (
                      <li
                        key={f}
                        className="rounded-full border border-[#E2E8F0] bg-white px-2.5 py-1 font-mono text-[11px] text-[#0F294A]"
                      >
                        {f}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <div className="text-xs font-semibold text-[#0F294A]">
                    Known Model Limitations
                  </div>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-[#64748B]">
                    {(mlInfo.knownLimitations && mlInfo.knownLimitations.length > 0
                      ? mlInfo.knownLimitations
                      : [
                          'Linear log-odds boundary does not model complex non-linear interactions.',
                          'Periodic recalibration is recommended as portfolio composition evolves.',
                          'Decision-support indicator only — final credit approval remains with the lender.',
                        ]
                    ).map((lim, i) => (
                      <li key={i}>{lim}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
