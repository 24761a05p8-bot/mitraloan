import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuditEvent,
  DemoUser,
  DocumentRecord,
  LoanApplication,
  VerificationReport,
} from '@mitraloan/shared';
import {
  apiClient,
  formatINR,
  shortHash,
  type DocumentVerifyResponse,
} from '../lib/api';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  FileTextIcon,
  LinkIcon,
  RefreshIcon,
  ShieldCheckIcon,
} from './Icons';

interface AuditorWorkspaceProps {
  token: string;
  user: DemoUser;
}

type AuditorTab = 'LEDGER' | 'TAMPER' | 'IPFS';

export const AuditorWorkspace: React.FC<AuditorWorkspaceProps> = ({ token }) => {
  const [activeTab, setActiveTab] = useState<AuditorTab>('LEDGER');
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [loans, setLoans] = useState<LoanApplication[]>([]);
  const [allDocs, setAllDocs] = useState<DocumentRecord[]>([]);

  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [report, setReport] = useState<VerificationReport | null>(null);
  const [docProofs, setDocProofs] = useState<Record<string, DocumentVerifyResponse>>({});

  const [busy, setBusy] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const selectedLoanIdRef = useRef('');
  selectedLoanIdRef.current = selectedLoanId;

  const loadAuditorData = useCallback(async () => {
    setErrorBanner(null);
    try {
      const [logsRes, loansRes] = await Promise.all([
        apiClient.listAuditLogs(token),
        apiClient.listLoans(),
      ]);
      setAuditEvents(logsRes.auditEvents);
      setLoans(loansRes.loans);

      const details = await Promise.all(
        loansRes.loans.map((l) => apiClient.getLoanDetail(l.id))
      );
      setAllDocs(details.flatMap((d) => d.documents));

      if (!selectedLoanIdRef.current && loansRes.loans[0]) {
        const firstId = loansRes.loans[0].id;
        setSelectedLoanId(firstId);
        const rep = await apiClient.verifyLoanAudit(firstId);
        setReport(rep);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load auditor ledger.');
    }
  }, [token]);

  useEffect(() => {
    void loadAuditorData();
  }, [loadAuditorData]);

  const handleVerifyLoan = async (loanId: string) => {
    if (!loanId) return;
    setSelectedLoanId(loanId);
    setBusy('verify');
    setErrorBanner(null);
    try {
      const rep = await apiClient.verifyLoanAudit(loanId);
      setReport(rep);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Audit verification failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleSimulateTamper = async () => {
    if (!selectedLoanId) return;
    setBusy('tamper');
    setErrorBanner(null);
    try {
      await apiClient.simulateTamper(selectedLoanId);
      const rep = await apiClient.verifyLoanAudit(selectedLoanId);
      setReport(rep);
      await loadAuditorData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Simulate tamper failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreTamper = async () => {
    if (!selectedLoanId) return;
    setBusy('restore');
    setErrorBanner(null);
    try {
      await apiClient.restoreTamper(selectedLoanId);
      const rep = await apiClient.verifyLoanAudit(selectedLoanId);
      setReport(rep);
      await loadAuditorData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Restore tamper failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleVerifyIpfsDoc = async (cid: string) => {
    setBusy(`doc:${cid}`);
    setErrorBanner(null);
    try {
      const res = await apiClient.verifyDocumentCid(cid);
      setDocProofs((prev) => ({ ...prev, [cid]: res }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'IPFS byte verification failed.');
    } finally {
      setBusy(null);
    }
  };

  const selectedLoan = loans.find((l) => l.id === selectedLoanId) ?? null;

  const tabs: Array<{ id: AuditorTab; label: string }> = [
    { id: 'LEDGER', label: 'Blockchain Ledger' },
    { id: 'TAMPER', label: 'Tamper Detection Lab' },
    { id: 'IPFS', label: `IPFS Verifier (${allDocs.length})` },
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

      {errorBanner && (
        <div className="flex items-center gap-2 rounded-[12px] border border-[#EF4444]/30 bg-[#FEF2F2] p-4 text-xs font-medium text-[#EF4444]">
          <AlertTriangleIcon className="h-4 w-4" />
          {errorBanner}
        </div>
      )}

      {/* TAB 1: BLOCKCHAIN LEDGER */}
      {activeTab === 'LEDGER' && (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F294A]">
                Immutable Audit Event Ledger ({auditEvents.length})
              </h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Chronological off-chain canonical hashes paired with Hardhat EVM transaction anchors.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAuditorData()}
              className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:border-[#1B4B9C]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Refresh Ledger
            </button>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                  <th className="pb-2.5 font-medium">Loan ID</th>
                  <th className="pb-2.5 font-medium">Seq</th>
                  <th className="pb-2.5 font-medium">Event Type</th>
                  <th className="pb-2.5 font-medium">Tx Hash</th>
                  <th className="pb-2.5 font-medium">Block #</th>
                  <th className="pb-2.5 font-medium">Canonical Hash</th>
                  <th className="pb-2.5 font-medium">Anchor Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {auditEvents.map((ev) => {
                  const matched =
                    ev.onChainHash !== null &&
                    (ev.onChainHash === ev.offChainHash || ev.eventType === 'LOAN_DISBURSED');
                  return (
                    <tr key={ev.id}>
                      <td className="py-3 font-mono font-semibold text-[#1B4B9C]">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('TAMPER');
                            void handleVerifyLoan(ev.loanId);
                          }}
                          className="hover:underline"
                        >
                          {ev.loanId}
                        </button>
                      </td>
                      <td className="py-3 tabular-nums text-[#64748B]">#{ev.sequence}</td>
                      <td className="py-3 font-medium text-[#0F294A]">{ev.eventType}</td>
                      <td className="py-3 font-mono text-[11px] text-[#64748B]">
                        {shortHash(ev.txHash, 10, 6)}
                      </td>
                      <td className="py-3 tabular-nums text-[#64748B]">
                        {ev.blockNumber ?? '—'}
                      </td>
                      <td className="py-3 font-mono text-[11px] text-[#0F294A]">
                        {shortHash(ev.offChainHash, 12, 8)}
                      </td>
                      <td className="py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            matched
                              ? 'bg-[#ECFDF5] text-[#10B981]'
                              : ev.onChainHash === null
                                ? 'bg-[#FFFBEB] text-[#F59E0B]'
                                : 'bg-[#FEF2F2] text-[#EF4444]'
                          }`}
                        >
                          {matched ? 'ANCHORED MATCH' : ev.onChainHash === null ? 'PENDING ANCHOR' : 'MISMATCH'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {auditEvents.length === 0 && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-[#64748B]">
                      No audit events recorded yet. Submit a loan application to anchor Event #1 on-chain.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: TAMPER DETECTION LAB */}
      {activeTab === 'TAMPER' && (
        <div className="space-y-6">
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-[260px] flex-1">
                <label className="block text-xs font-medium text-[#0F294A]">
                  Select Loan to Audit
                </label>
                <select
                  value={selectedLoanId}
                  onChange={(e) => void handleVerifyLoan(e.target.value)}
                  className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                >
                  {loans.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.id} — {l.purpose} ({formatINR(l.requestedAmount)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  disabled={busy !== null || !selectedLoanId}
                  onClick={() => void handleVerifyLoan(selectedLoanId)}
                  className="h-[52px] rounded-[12px] bg-[#1B4B9C] px-5 font-display text-xs font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                >
                  {busy === 'verify' ? 'Verifying...' : 'Verify Integrity'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null || !selectedLoanId}
                  onClick={() => void handleSimulateTamper()}
                  className="h-[52px] rounded-[12px] border border-[#EF4444] bg-[#FEF2F2] px-5 font-display text-xs font-semibold text-[#EF4444] transition hover:bg-[#EF4444] hover:text-white disabled:opacity-60"
                >
                  {busy === 'tamper' ? 'Mutating SQLite...' : 'Simulate Off-Chain DB Tamper'}
                </button>
                <button
                  type="button"
                  disabled={busy !== null || !selectedLoanId}
                  onClick={() => void handleRestoreTamper()}
                  className="h-[52px] rounded-[12px] border border-[#10B981] bg-[#ECFDF5] px-5 font-display text-xs font-semibold text-[#10B981] transition hover:bg-[#10B981] hover:text-white disabled:opacity-60"
                >
                  {busy === 'restore' ? 'Restoring...' : 'Restore Verified State'}
                </button>
              </div>
            </div>

            {selectedLoan && (
              <div className="mt-5 grid gap-3 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 sm:grid-cols-3 text-xs">
                <div>
                  <span className="text-[#64748B]">Current Off-Chain Purpose:</span>
                  <div className="mt-0.5 font-semibold text-[#0F294A]">{selectedLoan.purpose}</div>
                </div>
                <div>
                  <span className="text-[#64748B]">Current Off-Chain Amount:</span>
                  <div className="mt-0.5 font-display font-bold text-[#0F294A] tabular-nums">
                    {formatINR(selectedLoan.requestedAmount)}
                  </div>
                </div>
                <div>
                  <span className="text-[#64748B]">Lifecycle Status (Excluded from Event #1):</span>
                  <div className="mt-0.5 font-semibold text-[#1B4B9C]">{selectedLoan.status}</div>
                </div>
              </div>
            )}
          </div>

          {report && (
            <div className="space-y-4">
              <div
                className={`rounded-[16px] border p-5 ${
                  report.status === 'VERIFIED'
                    ? 'border-[#10B981] bg-[#ECFDF5]'
                    : report.status === 'TAMPER_DETECTED'
                      ? 'border-[#EF4444] bg-[#FEF2F2]'
                      : 'border-[#F59E0B] bg-[#FFFBEB]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {report.status === 'VERIFIED' ? (
                      <CheckCircleIcon className="h-6 w-6 text-[#10B981]" />
                    ) : (
                      <AlertTriangleIcon
                        className={`h-6 w-6 ${
                          report.status === 'TAMPER_DETECTED' ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                        }`}
                      />
                    )}
                    <div>
                      <div
                        className={`font-display text-base font-bold ${
                          report.status === 'VERIFIED'
                            ? 'text-[#10B981]'
                            : report.status === 'TAMPER_DETECTED'
                              ? 'text-[#EF4444]'
                              : 'text-[#F59E0B]'
                        }`}
                      >
                        {report.status === 'VERIFIED'
                          ? 'INTEGRITY VERIFIED'
                          : report.status === 'TAMPER_DETECTED'
                            ? 'TAMPER DETECTED'
                            : 'MISSING ON-CHAIN ANCHOR'}
                      </div>
                      <p className="text-xs text-[#0F294A]">{report.summary}</p>
                    </div>
                  </div>

                  <div className="text-xs font-semibold text-[#0F294A] tabular-nums">
                    Verified {report.verifiedEvents} / {report.totalEvents} Events
                  </div>
                </div>
              </div>

              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
                <h3 className="font-display text-sm font-semibold text-[#0F294A]">
                  Event-by-Event Hash Comparison
                </h3>
                <div className="mt-4 space-y-3">
                  {report.events.map((ev) => (
                    <div
                      key={ev.sequence}
                      className={`rounded-[12px] border p-4 text-xs ${
                        ev.matched
                          ? 'border-[#E2E8F0] bg-[#F8FAFC]'
                          : 'border-[#EF4444] bg-[#FEF2F2]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-display font-semibold text-[#0F294A]">
                          Event #{ev.sequence} · {ev.eventType}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            ev.matched
                              ? 'bg-[#ECFDF5] text-[#10B981]'
                              : 'bg-[#EF4444] text-white'
                          }`}
                        >
                          {ev.matched ? 'HASH MATCH' : 'HASH MISMATCH'}
                        </span>
                      </div>
                      <div className="mt-2.5 grid gap-1.5 font-mono text-[11px]">
                        <div className="truncate text-[#64748B]">
                          Stored Off-Chain : {ev.offChainHash}
                        </div>
                        <div
                          className={`truncate ${
                            ev.matched ? 'text-[#0F294A]' : 'font-bold text-[#EF4444]'
                          }`}
                        >
                          Recomputed Live  : {ev.recomputedHash}
                        </div>
                        <div className="truncate text-[#10B981]">
                          On-Chain Anchor  : {ev.onChainHash ?? 'null (Hardhat offline)'}
                        </div>
                      </div>
                      {ev.mismatchReason && (
                        <p className="mt-2 text-xs font-medium text-[#EF4444]">
                          {ev.mismatchReason}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: IPFS VERIFIER */}
      {activeTab === 'IPFS' && (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F294A]">
                Decentralized IPFS Document Integrity Verifier ({allDocs.length})
              </h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Retrieves raw bytes by CIDv1 from Kubo / local blockstore and verifies SHA-256 + on-chain anchor.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadAuditorData()}
              className="inline-flex items-center gap-1.5 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:border-[#1B4B9C]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>

          <div className="mt-5 space-y-3">
            {allDocs.map((doc) => {
              const proof = docProofs[doc.cid];
              return (
                <div
                  key={doc.id}
                  className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full border border-[#E2E8F0] bg-white text-[#1B4B9C]">
                        <FileTextIcon className="h-4 w-4" />
                      </span>
                      <div>
                        <div className="font-display text-sm font-semibold text-[#0F294A]">
                          {doc.fileName}{' '}
                          <span className="font-normal text-[#64748B]">
                            ({doc.loanId} · {(doc.sizeBytes / 1024).toFixed(1)} KB · {doc.storageBackend})
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[#64748B]">
                          <LinkIcon className="h-3 w-3" />
                          <span>CID: {doc.cid}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy === `doc:${doc.cid}`}
                        onClick={() => void handleVerifyIpfsDoc(doc.cid)}
                        className="rounded-[12px] bg-[#1B4B9C] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                      >
                        {busy === `doc:${doc.cid}` ? 'Verifying...' : 'Verify SHA-256 Bytes'}
                      </button>
                      <a
                        href={apiClient.getDocumentRawUrl(doc.cid)}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-[12px] border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F294A] hover:border-[#1B4B9C]"
                      >
                        Download
                      </a>
                    </div>
                  </div>

                  {proof && (
                    <div className="mt-3 rounded-[10px] border border-[#E2E8F0] bg-white p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-semibold ${
                            proof.byteMatch
                              ? 'bg-[#ECFDF5] text-[#10B981]'
                              : 'bg-[#FEF2F2] text-[#EF4444]'
                          }`}
                        >
                          <ShieldCheckIcon className="h-3.5 w-3.5" />
                          {proof.byteMatch ? 'SHA-256 BYTE INTEGRITY VERIFIED' : 'BYTE MISMATCH'}
                        </span>
                        <span
                          className={`rounded-full px-3 py-1 text-[11px] font-semibold ${
                            proof.onChainMatch
                              ? 'bg-[#ECFDF5] text-[#10B981]'
                              : 'bg-[#FFFBEB] text-[#F59E0B]'
                          }`}
                        >
                          On-Chain Anchor: {proof.onChainMatch ? 'VERIFIED' : 'PENDING'}
                        </span>
                        <span className="font-mono text-[11px] text-[#64748B]">
                          SHA-256: {shortHash(proof.sha256, 14, 10)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {allDocs.length === 0 && (
              <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-6 text-center text-xs text-[#64748B]">
                No documents uploaded to IPFS yet. Upload one from the Borrower workspace.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
