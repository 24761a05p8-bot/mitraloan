import React, { useCallback, useEffect, useState } from 'react';
import type { DemoUser, LoanApplication, TransactionRecord, UserRole } from '@mitraloan/shared';
import {
  apiClient,
  shortHash,
  type HealthResponse,
  type MlModelInfoResponse,
} from '../lib/api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CpuIcon,
  DatabaseIcon,
  RefreshIcon,
  ShieldCheckIcon,
} from './Icons';
import { VcCard } from './VcCard';

interface AdminWorkspaceProps {
  token: string;
  user: DemoUser;
}

type AdminTab = 'USERS' | 'HEALTH';

interface DirectoryEntry {
  key: string;
  name: string;
  role: UserRole | 'PARTICIPANT';
  did: string;
  evmAddress: string;
  kycStatus: string;
  source: string;
}

export const AdminWorkspace: React.FC<AdminWorkspaceProps> = ({ token, user }) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('USERS');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [mlInfo, setMlInfo] = useState<MlModelInfoResponse | null>(null);
  const [participants, setParticipants] = useState<DirectoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [healthRes, mlRes, loansRes, auditRes] = await Promise.all([
        apiClient.health(),
        apiClient.getMlModelInfo(),
        apiClient.listLoans(),
        apiClient.listAuditLogs(token).catch(() => ({ auditEvents: [], transactions: [] as TransactionRecord[] })),
      ]);

      setHealth(healthRes);
      setMlInfo(mlRes);

      const map = new Map<string, DirectoryEntry>();
      map.set(user.evmAddress.toLowerCase(), {
        key: user.id,
        name: user.name,
        role: user.role,
        did: user.did,
        evmAddress: user.evmAddress,
        kycStatus: user.kycStatus,
        source: 'Signed-in Admin',
      });

      loansRes.loans.forEach((l: LoanApplication) => {
        const key = l.borrowerEvmAddress.toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            key: l.borrowerId,
            name: `Borrower (${l.borrowerId})`,
            role: 'BORROWER',
            did: l.borrowerDid,
            evmAddress: l.borrowerEvmAddress,
            kycStatus: 'ON_CHAIN_ACTIVE',
            source: `Loan ${l.id}`,
          });
        }
      });

      auditRes.transactions.forEach((tx: TransactionRecord) => {
        const key = tx.actorAddress.toLowerCase();
        if (!map.has(key)) {
          map.set(key, {
            key: tx.actorId,
            name: `Participant (${tx.actorId})`,
            role: tx.txType === 'LOAN_APPROVE' || tx.txType === 'LOAN_DISBURSE' ? 'LENDER' : 'PARTICIPANT',
            did: `did:mitraloan:actor:${tx.actorId}`,
            evmAddress: tx.actorAddress,
            kycStatus: 'REGISTERED',
            source: `Tx ${tx.txType}`,
          });
        }
      });

      setParticipants(Array.from(map.values()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin telemetry.');
    } finally {
      setLoading(false);
    }
  }, [token, user]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const tabs: Array<{ id: AdminTab; label: string }> = [
    { id: 'USERS', label: 'Users & Credentials' },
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
          <AlertTriangleIcon className="h-4 w-4" />
          {error}
        </div>
      )}

      {/* TAB 1: USERS & CREDENTIALS */}
      {activeTab === 'USERS' && (
        <div className="space-y-6">
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F294A]">
                  Participant Registry &amp; Hardhat Wallet Bindings ({participants.length})
                </h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  Active demo participants discovered from live loans, on-chain transactions, and your session.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadAdminData()}
                className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:border-[#1B4B9C]"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                    <th className="pb-2.5 font-medium">Participant</th>
                    <th className="pb-2.5 font-medium">Role</th>
                    <th className="pb-2.5 font-medium">DID</th>
                    <th className="pb-2.5 font-medium">Hardhat Wallet</th>
                    <th className="pb-2.5 font-medium">Credential / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {participants.map((p) => (
                    <tr key={p.key}>
                      <td className="py-3 font-medium text-[#0F294A]">{p.name}</td>
                      <td className="py-3">
                        <span className="rounded-full bg-[#1B4B9C]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#1B4B9C]">
                          {p.role}
                        </span>
                      </td>
                      <td className="py-3 font-mono text-[11px] text-[#0F294A]">{p.did}</td>
                      <td className="py-3 font-mono text-[11px] text-[#64748B]">{shortHash(p.evmAddress, 10, 8)}</td>
                      <td className="py-3">
                        <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#10B981]">
                          <ShieldCheckIcon className="h-3 w-3" />
                          {p.kycStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {!loading && participants.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-[#64748B]">
                        No participants discovered yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <VcCard vc={user.vc} title="Admin Session Digital Verifiable Credential" />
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
                    OTP Delivery Adapter
                  </span>
                  <span className="rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-semibold text-[#10B981]">
                    {health.providers.otp.toUpperCase()}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#64748B]">
                  Active SMS adapter: <span className="font-mono text-[#0F294A]">{health.providers.smsAdapter}</span> ·
                  Firebase Admin: <span className="font-semibold">{health.providers.firebaseAdmin ? 'Configured' : 'Standby'}</span>
                </p>
              </div>

              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
                <div className="flex items-center justify-between">
                  <span className="font-display text-sm font-semibold text-[#0F294A]">
                    PAN Verification / eKYC Adapter
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      health.providers.liveKyc
                        ? 'bg-[#ECFDF5] text-[#10B981]'
                        : 'bg-[#F8FAFC] text-[#1B4B9C]'
                    }`}
                  >
                    {health.providers.liveKyc ? 'LIVE PAN API' : 'SANDBOX DEMO'}
                  </span>
                </div>
                <p className="mt-2 text-xs text-[#64748B]">
                  Active KYC adapter: <span className="font-mono text-[#0F294A]">{health.providers.kycAdapter}</span>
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
                      Dataset Size: {mlInfo.datasetSize ?? '2,500'} synthetic rows · Strictly non-protected features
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
                    { label: '5-Fold Weighted F1', value: mlInfo.cvMetrics.weightedF1 ?? mlInfo.cvMetrics.f1Weighted },
                    { label: '5-Fold Brier Score', value: mlInfo.cvMetrics.brierScore },
                  ]
                    .filter((item) => typeof item.value === 'number')
                    .map((item) => (
                      <div key={item.label} className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                        <div className="text-[11px] font-medium uppercase text-[#64748B]">{item.label}</div>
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
                          'Trained exclusively on synthetic data for hackathon demonstration.',
                          'Linear log-odds boundary does not model complex non-linear interactions.',
                          'Decision-support indicator only — never autonomous real-world credit denial.',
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
