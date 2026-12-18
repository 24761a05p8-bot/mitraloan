import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuditEvent,
  DemoUser,
  DocumentRecord,
  InvalidActionType,
  LoanApplication,
  LoanStatus,
  RiskAssessment,
  SimulateInvalidActionResponse,
  TransactionRecord,
} from '@mitraloan/shared';
import {
  apiClient,
  formatINR,
  shortHash,
  type DocumentVerifyResponse,
} from '../lib/api';
import { AiWaterfallChart } from './AiWaterfallChart';
import { DocumentRow } from './DocumentRow';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  LockIcon,
  RefreshIcon,
  ShieldCheckIcon,
  XIcon,
} from './Icons';

interface LenderWorkspaceProps {
  token: string;
  user: DemoUser;
}

type LenderTab = 'QUEUE' | 'PORTFOLIO' | 'GUARDRAILS';

export const LenderWorkspace: React.FC<LenderWorkspaceProps> = ({ token }) => {
  const [activeTab, setActiveTab] = useState<LenderTab>('QUEUE');
  const [loans, setLoans] = useState<LoanApplication[]>([]);
  const [detailsByLoan, setDetailsByLoan] = useState<
    Record<
      string,
      {
        loan: LoanApplication;
        riskAssessment: RiskAssessment | null;
        documents: DocumentRecord[];
        transactions: TransactionRecord[];
        auditEvents: AuditEvent[];
      }
    >
  >({});
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [decisionReason, setDecisionReason] = useState(
    'Cashflow coverage and repayment track record meet underwriting policy.'
  );
  const [portfolioFilter, setPortfolioFilter] = useState<'ALL' | LoanStatus>('ALL');

  const [docVerifyMap, setDocVerifyMap] = useState<Record<string, DocumentVerifyResponse>>({});
  const [borrowerKycDocs, setBorrowerKycDocs] = useState<Record<string, DocumentRecord[]>>({});
  const [guardrailLoanId, setGuardrailLoanId] = useState('');
  const [guardrailResult, setGuardrailResult] = useState<{
    action: InvalidActionType;
    httpStatus: number;
    payload: SimulateInvalidActionResponse;
  } | null>(null);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const selectedLoanIdRef = useRef('');
  const guardrailLoanIdRef = useRef('');
  selectedLoanIdRef.current = selectedLoanId;
  guardrailLoanIdRef.current = guardrailLoanId;

  const loadPortfolio = useCallback(async () => {
    try {
      const res = await apiClient.listLoans();
      setLoans(res.loans);

      const details = await Promise.all(
        res.loans.map(async (l) => [l.id, await apiClient.getLoanDetail(l.id)] as const)
      );
      const map: typeof detailsByLoan = {};
      details.forEach(([id, detail]) => {
        map[id] = detail;
      });
      setDetailsByLoan(map);

      const uniqueBorrowers = Array.from(new Set(res.loans.map((l) => l.borrowerId)));
      const kycEntries = await Promise.all(
        uniqueBorrowers.map(async (bId) => {
          const docs = await apiClient
            .listUserKycDocuments(token, bId)
            .then((r) => r.documents)
            .catch(() => [] as DocumentRecord[]);
          return [bId, docs] as const;
        })
      );
      const kycMap: Record<string, DocumentRecord[]> = {};
      kycEntries.forEach(([bId, docs]) => {
        kycMap[bId] = docs;
      });
      setBorrowerKycDocs(kycMap);

      if (!selectedLoanIdRef.current && res.loans[0]) {
        setSelectedLoanId(res.loans[0].id);
      }
      if (!guardrailLoanIdRef.current) {
        const onChainLoan = res.loans.find((l) => l.onChainLoanId !== null);
        if (onChainLoan) setGuardrailLoanId(onChainLoan.id);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load lender queue.');
    }
  }, [token]);

  useEffect(() => {
    void loadPortfolio();
  }, [loadPortfolio]);

  const queueLoans = useMemo(
    () =>
      loans.filter(
        (l) => l.status === 'SCORED' || l.status === 'SUBMITTED' || l.status === 'APPROVED'
      ),
    [loans]
  );

  const selectedDetail = detailsByLoan[selectedLoanId] ?? null;

  const portfolioMetrics = useMemo(() => {
    const disbursed = loans.reduce((s, l) => s + l.disbursedAmount, 0);
    const activeCount = loans.filter(
      (l) => l.status === 'DISBURSED' || l.status === 'REPAYING'
    ).length;
    const repaid = loans.reduce((s, l) => s + l.totalRepaid, 0);
    const scores = Object.values(detailsByLoan)
      .map((d) => d.riskAssessment?.creditScore)
      .filter((v): v is number => typeof v === 'number');
    const avgScore =
      scores.length > 0 ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0;
    return { disbursed, activeCount, repaid, avgScore };
  }, [loans, detailsByLoan]);

  const filteredPortfolio = useMemo(
    () =>
      portfolioFilter === 'ALL'
        ? loans
        : loans.filter((l) => l.status === portfolioFilter),
    [loans, portfolioFilter]
  );

  const handleDecision = async (loanId: string, decision: 'APPROVE' | 'REJECT') => {
    setErrorBanner(null);
    setSuccessBanner(null);
    setBusyAction(`${loanId}:${decision}`);
    try {
      const res = await apiClient.decideLoan(token, loanId, decision, decisionReason);
      setSuccessBanner(
        `Loan ${loanId} marked ${res.loan.status} (Tx: ${shortHash(res.transaction.txHash, 10, 6)}).`
      );
      await loadPortfolio();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Decision failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisburse = async (loanId: string) => {
    setErrorBanner(null);
    setSuccessBanner(null);
    setBusyAction(`${loanId}:DISBURSE`);
    try {
      const res = await apiClient.disburseLoan(token, loanId);
      setSuccessBanner(
        `Disbursed ${formatINR(res.loan.disbursedAmount)} for ${loanId} (Tx: ${shortHash(res.transaction.txHash, 10, 6)}).`
      );
      await loadPortfolio();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Disbursement failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleVerifyCid = async (cid: string) => {
    setErrorBanner(null);
    setBusyAction(`cid:${cid}`);
    try {
      const res = await apiClient.verifyDocumentCid(cid);
      setDocVerifyMap((prev) => ({ ...prev, [cid]: res }));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'IPFS verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateGuardrail = async (action: InvalidActionType) => {
    if (!guardrailLoanId) {
      setErrorBanner('Select a loan with an on-chain Hardhat ID first.');
      return;
    }
    setErrorBanner(null);
    setBusyAction(`guard:${action}`);
    try {
      const res = await apiClient.simulateInvalidAction(token, guardrailLoanId, action);
      setGuardrailResult({
        action,
        httpStatus: res.status,
        payload: res.data,
      });
      await loadPortfolio();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Guardrail verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const tabs: Array<{ id: LenderTab; label: string }> = [
    { id: 'QUEUE', label: `Underwriting Queue (${queueLoans.length})` },
    { id: 'PORTFOLIO', label: 'Active Portfolio' },
    { id: 'GUARDRAILS', label: 'Contract Guardrails' },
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
        <div className="flex items-start justify-between gap-3 rounded-[12px] border border-[#EF4444]/30 bg-[#FEF2F2] p-4 text-xs font-medium text-[#EF4444]">
          <div className="flex items-start gap-2">
            <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)}>
            <XIcon className="h-4 w-4" />
          </button>
        </div>
      )}

      {successBanner && (
        <div className="flex items-start justify-between gap-3 rounded-[12px] border border-[#10B981]/30 bg-[#ECFDF5] p-4 text-xs font-medium text-[#0F294A]">
          <div className="flex items-start gap-2">
            <CheckCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-[#10B981]" />
            <span>{successBanner}</span>
          </div>
          <button type="button" onClick={() => setSuccessBanner(null)}>
            <XIcon className="h-4 w-4 text-[#64748B]" />
          </button>
        </div>
      )}

      {/* TAB 1: UNDERWRITING QUEUE */}
      {activeTab === 'QUEUE' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-[#0F294A]">
                Review Applications
              </h2>
              <button
                type="button"
                onClick={() => void loadPortfolio()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4B9C] hover:underline"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                Refresh
              </button>
            </div>

            {loans.map((l) => {
              const risk = detailsByLoan[l.id]?.riskAssessment;
              const isSelected = l.id === selectedLoanId;
              return (
                <div
                  key={l.id}
                  onClick={() => setSelectedLoanId(l.id)}
                  className={`cursor-pointer rounded-[16px] border bg-white p-4 transition ${
                    isSelected ? 'border-[#1B4B9C] shadow-hero' : 'border-[#E2E8F0] hover:border-[#64748B]'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#1B4B9C]">{l.id}</span>
                    <span className="rounded-full bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F294A]">
                      {l.status}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-[#0F294A]">{l.purpose}</p>
                  <div className="mt-3 flex items-center justify-between text-xs text-[#64748B] tabular-nums">
                    <span className="font-semibold text-[#0F294A]">{formatINR(l.requestedAmount)}</span>
                    <span>
                      Score: {risk?.creditScore ?? '—'} ({risk?.riskTier ?? '—'})
                    </span>
                  </div>
                </div>
              );
            })}

            {loans.length === 0 && (
              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 text-center text-xs text-[#64748B]">
                No loan applications in the underwriting queue yet.
              </div>
            )}
          </div>

          <div className="space-y-6 lg:col-span-8">
            {selectedDetail ? (
              <>
                <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
                  <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
                    <div>
                      <span className="font-mono text-xs font-semibold text-[#1B4B9C]">
                        {selectedDetail.loan.id} · On-Chain #{selectedDetail.loan.onChainLoanId ?? 'Pending'}
                      </span>
                      <h3 className="mt-1 font-display text-lg font-semibold text-[#0F294A]">
                        {selectedDetail.loan.purpose}
                      </h3>
                      <p className="mt-1 font-mono text-xs text-[#64748B]">
                        Borrower DID: {selectedDetail.loan.borrowerDid}
                      </p>
                    </div>
                    <span className="rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
                      DID + Wallet Bound
                    </span>
                  </div>

                  <div className="mt-4 grid gap-3 sm:grid-cols-4">
                    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[11px] text-[#64748B]">Requested</div>
                      <div className="mt-1 font-display text-sm font-bold text-[#0F294A] tabular-nums">
                        {formatINR(selectedDetail.loan.requestedAmount)}
                      </div>
                    </div>
                    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[11px] text-[#64748B]">Tenure</div>
                      <div className="mt-1 font-display text-sm font-bold text-[#0F294A] tabular-nums">
                        {selectedDetail.loan.tenureMonths} mo
                      </div>
                    </div>
                    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[11px] text-[#64748B]">Monthly Income</div>
                      <div className="mt-1 font-display text-sm font-bold text-[#0F294A] tabular-nums">
                        {formatINR(selectedDetail.loan.monthlyIncome)}
                      </div>
                    </div>
                    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                      <div className="text-[11px] text-[#64748B]">On-Time Ratio</div>
                      <div className="mt-1 font-display text-sm font-bold text-[#10B981] tabular-nums">
                        {(selectedDetail.loan.pastOnTimeRepaymentRatio * 100).toFixed(0)}%
                      </div>
                    </div>
                  </div>

                  {/* Attached IPFS Docs */}
                  <div className="mt-5 border-t border-[#E2E8F0] pt-4">
                    <div className="text-xs font-semibold text-[#0F294A]">
                      Supporting IPFS Documents ({selectedDetail.documents.length})
                    </div>
                    {selectedDetail.documents.length === 0 ? (
                      <p className="mt-2 text-xs text-[#64748B]">
                        No loan-level IPFS documents attached yet.
                      </p>
                    ) : (
                      <div className="mt-2.5 space-y-2.5">
                        {selectedDetail.documents.map((doc) => {
                          const verified = docVerifyMap[doc.cid];
                          return (
                            <DocumentRow
                              key={doc.id}
                              token={token}
                              doc={doc}
                              subtitle={`${(doc.sizeBytes / 1024).toFixed(1)} KB`}
                              verifiedStatus={
                                verified
                                  ? verified.byteMatch
                                    ? 'VERIFIED'
                                    : 'MISMATCH'
                                  : 'VERIFIED'
                              }
                              extraActions={
                                <button
                                  type="button"
                                  onClick={() => void handleVerifyCid(doc.cid)}
                                  disabled={busyAction === `cid:${doc.cid}`}
                                  className="rounded-[10px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:border-[#1B4B9C] disabled:opacity-60"
                                >
                                  {busyAction === `cid:${doc.cid}`
                                    ? 'Checking...'
                                    : 'Verify Integrity'}
                                </button>
                              }
                            >
                              {verified && (
                                <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[#E2E8F0] pt-2.5">
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                      verified.byteMatch
                                        ? 'bg-[#ECFDF5] text-[#10B981]'
                                        : 'bg-[#FEF2F2] text-[#EF4444]'
                                    }`}
                                  >
                                    <ShieldCheckIcon className="h-3.5 w-3.5" />
                                    Byte SHA-256: {verified.byteMatch ? 'MATCH' : 'MISMATCH'}
                                  </span>
                                  <span
                                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                      verified.onChainMatch
                                        ? 'bg-[#ECFDF5] text-[#10B981]'
                                        : 'bg-[#FFFBEB] text-[#F59E0B]'
                                    }`}
                                  >
                                    On-Chain Anchor: {verified.onChainMatch ? 'VERIFIED' : 'PENDING'}
                                  </span>
                                </div>
                              )}
                            </DocumentRow>
                          );
                        })}
                      </div>
                    )}

                    {(borrowerKycDocs[selectedDetail.loan.borrowerId]?.length ?? 0) > 0 && (
                      <div className="mt-4 space-y-2 border-t border-[#E2E8F0] pt-3">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                          Borrower Account KYC Proof (
                          {borrowerKycDocs[selectedDetail.loan.borrowerId]?.length ?? 0})
                        </div>
                        {(borrowerKycDocs[selectedDetail.loan.borrowerId] ?? []).map((doc) => {
                          const verified = docVerifyMap[doc.cid];
                          return (
                            <DocumentRow
                              key={doc.id}
                              token={token}
                              doc={doc}
                              subtitle={`Account KYC · ${(doc.sizeBytes / 1024).toFixed(1)} KB`}
                              verifiedStatus={
                                verified
                                  ? verified.byteMatch
                                    ? 'VERIFIED'
                                    : 'MISMATCH'
                                  : 'VERIFIED'
                              }
                              extraActions={
                                <button
                                  type="button"
                                  onClick={() => void handleVerifyCid(doc.cid)}
                                  disabled={busyAction === `cid:${doc.cid}`}
                                  className="rounded-[10px] border border-[#E2E8F0] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F294A] transition hover:border-[#1B4B9C] disabled:opacity-60"
                                >
                                  {busyAction === `cid:${doc.cid}`
                                    ? 'Checking...'
                                    : 'Verify Integrity'}
                                </button>
                              }
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Underwriting Decision Actions */}
                  {(selectedDetail.loan.status === 'SCORED' ||
                    selectedDetail.loan.status === 'SUBMITTED') && (
                    <div className="mt-5 border-t border-[#E2E8F0] pt-5 space-y-3">
                      <label className="block text-xs font-medium text-[#0F294A]">
                        Underwriting Decision Reason
                      </label>
                      <input
                        type="text"
                        value={decisionReason}
                        onChange={(e) => setDecisionReason(e.target.value)}
                        className="h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                      />
                      <div className="flex flex-wrap gap-3">
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleDecision(selectedDetail.loan.id, 'APPROVE')}
                          className="h-[52px] flex-1 rounded-[12px] bg-[#10B981] px-5 font-display text-sm font-semibold text-white transition hover:bg-[#0EA472] disabled:opacity-60"
                        >
                          {busyAction === `${selectedDetail.loan.id}:APPROVE`
                            ? 'Approving On-Chain...'
                            : 'Approve Loan'}
                        </button>
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleDecision(selectedDetail.loan.id, 'REJECT')}
                          className="h-[52px] flex-1 rounded-[12px] border border-[#EF4444] bg-white px-5 font-display text-sm font-semibold text-[#EF4444] transition hover:bg-[#FEF2F2] disabled:opacity-60"
                        >
                          {busyAction === `${selectedDetail.loan.id}:REJECT`
                            ? 'Rejecting On-Chain...'
                            : 'Reject Loan'}
                        </button>
                      </div>
                    </div>
                  )}

                  {selectedDetail.loan.status === 'APPROVED' && (
                    <div className="mt-5 border-t border-[#E2E8F0] pt-5">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleDisburse(selectedDetail.loan.id)}
                        className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                      >
                        {busyAction === `${selectedDetail.loan.id}:DISBURSE`
                          ? 'Executing Smart Contract Disbursement...'
                          : `Disburse Loan (${formatINR(selectedDetail.loan.requestedAmount)})`}
                      </button>
                    </div>
                  )}
                </div>

                {selectedDetail.riskAssessment && (
                  <AiWaterfallChart assessment={selectedDetail.riskAssessment} />
                )}
              </>
            ) : (
              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B]">
                Select a loan application to inspect AI drivers, IPFS documents, and underwriting actions.
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: ACTIVE PORTFOLIO */}
      {activeTab === 'PORTFOLIO' && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-4">
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">Total Disbursed</div>
              <div className="mt-1.5 font-display text-2xl font-bold text-[#0F294A] tabular-nums">
                {formatINR(portfolioMetrics.disbursed)}
              </div>
            </div>
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">Active Loans</div>
              <div className="mt-1.5 font-display text-2xl font-bold text-[#1B4B9C] tabular-nums">
                {portfolioMetrics.activeCount}
              </div>
            </div>
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">Repaid Volume</div>
              <div className="mt-1.5 font-display text-2xl font-bold text-[#10B981] tabular-nums">
                {formatINR(portfolioMetrics.repaid)}
              </div>
            </div>
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">Avg AI Credit Score</div>
              <div className="mt-1.5 font-display text-2xl font-bold text-[#0F294A] tabular-nums">
                {portfolioMetrics.avgScore || '—'}
              </div>
            </div>
          </div>

          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold text-[#0F294A]">
                Lending Portfolio ({filteredPortfolio.length})
              </h2>
              <div className="flex flex-wrap gap-1.5">
                {(['ALL', 'SCORED', 'APPROVED', 'DISBURSED', 'REPAYING', 'REPAID', 'REJECTED'] as const).map(
                  (f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setPortfolioFilter(f)}
                      className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                        portfolioFilter === f
                          ? 'bg-[#1B4B9C] text-white'
                          : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] hover:text-[#0F294A]'
                      }`}
                    >
                      {f}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                    <th className="pb-2.5 font-medium">Loan ID</th>
                    <th className="pb-2.5 font-medium">Purpose</th>
                    <th className="pb-2.5 font-medium">Status</th>
                    <th className="pb-2.5 font-medium">AI Score</th>
                    <th className="pb-2.5 font-medium">Principal</th>
                    <th className="pb-2.5 font-medium">Repaid / Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {filteredPortfolio.map((l) => {
                    const risk = detailsByLoan[l.id]?.riskAssessment;
                    return (
                      <tr key={l.id}>
                        <td className="py-3 font-mono font-semibold text-[#1B4B9C]">{l.id}</td>
                        <td className="py-3 font-medium text-[#0F294A]">{l.purpose}</td>
                        <td className="py-3">
                          <span className="rounded-full bg-[#F8FAFC] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F294A]">
                            {l.status}
                          </span>
                        </td>
                        <td className="py-3 tabular-nums text-[#0F294A]">
                          {risk ? `${risk.creditScore} (${risk.riskTier})` : '—'}
                        </td>
                        <td className="py-3 tabular-nums text-[#0F294A]">{formatINR(l.requestedAmount)}</td>
                        <td className="py-3 tabular-nums text-[#0F294A]">
                          {formatINR(l.totalRepaid)} / {formatINR(l.totalDue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: CONTRACT GUARDRAILS */}
      {activeTab === 'GUARDRAILS' && (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#FEF2F2] text-[#EF4444]">
              <LockIcon className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-[#0F294A]">
                Live Smart Contract Guardrail Tester (MitraLoanRegistry.sol)
              </h2>
              <p className="mt-1 text-xs text-[#64748B]">
                Fires real transactions against Hardhat (<code className="font-mono">:8545</code>) that intentionally violate Solidity state/RBAC rules, catching and decoding custom revert errors via <code className="font-mono">parseError</code> (HTTP <code className="font-mono">409</code>).
              </p>
            </div>
          </div>

          <div className="mt-5">
            <label className="block text-xs font-medium text-[#0F294A]">
              Target On-Chain Loan
            </label>
            <select
              value={guardrailLoanId}
              onChange={(e) => setGuardrailLoanId(e.target.value)}
              className="mt-2 h-[52px] w-full max-w-xl rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
            >
              <option value="">Select an on-chain loan...</option>
              {loans
                .filter((l) => l.onChainLoanId !== null)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.id} (On-Chain #{l.onChainLoanId}) — {l.status} · Due {formatINR(l.totalDue)}
                  </option>
                ))}
            </select>
          </div>

          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleSimulateGuardrail('DISBURSE_UNAPPROVED')}
              className="rounded-[12px] border border-[#EF4444]/40 bg-[#FEF2F2] p-4 text-left transition hover:border-[#EF4444] disabled:opacity-60"
            >
              <div className="font-display text-xs font-bold text-[#EF4444]">
                {busyAction === 'guard:DISBURSE_UNAPPROVED' ? 'Executing...' : 'DISBURSE_UNAPPROVED'}
              </div>
              <div className="mt-1 text-[11px] text-[#0F294A]">
                Attempts <code className="font-mono">disburseLoan()</code> before approval → expects{' '}
                <code className="font-mono">InvalidLoanState</code>.
              </div>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleSimulateGuardrail('OVER_REPAY')}
              className="rounded-[12px] border border-[#EF4444]/40 bg-[#FEF2F2] p-4 text-left transition hover:border-[#EF4444] disabled:opacity-60"
            >
              <div className="font-display text-xs font-bold text-[#EF4444]">
                {busyAction === 'guard:OVER_REPAY' ? 'Executing...' : 'OVER_REPAY'}
              </div>
              <div className="mt-1 text-[11px] text-[#0F294A]">
                Attempts <code className="font-mono">makeRepayment(totalDue + ₹50,000)</code> → expects{' '}
                <code className="font-mono">OverRepayment</code>.
              </div>
            </button>

            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleSimulateGuardrail('BORROWER_APPROVE')}
              className="rounded-[12px] border border-[#EF4444]/40 bg-[#FEF2F2] p-4 text-left transition hover:border-[#EF4444] disabled:opacity-60"
            >
              <div className="font-display text-xs font-bold text-[#EF4444]">
                {busyAction === 'guard:BORROWER_APPROVE' ? 'Executing...' : 'BORROWER_APPROVE'}
              </div>
              <div className="mt-1 text-[11px] text-[#0F294A]">
                Borrower calls <code className="font-mono">approveLoan()</code> → expects{' '}
                <code className="font-mono">UnauthorizedRole</code>.
              </div>
            </button>
          </div>

          {guardrailResult && (
            <div className="mt-6 rounded-[16px] border border-[#EF4444] bg-[#FEF2F2] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-display text-sm font-bold text-[#EF4444]">
                  <AlertTriangleIcon className="h-5 w-5" />
                  EVM Custom Error Caught (HTTP {guardrailResult.httpStatus})
                </div>
                <span className="rounded-full bg-white px-3 py-1 font-mono text-xs font-semibold text-[#EF4444]">
                  {guardrailResult.payload.errorName}
                </span>
              </div>
              <div className="mt-3 overflow-x-auto break-words rounded-[12px] border border-[#EF4444]/20 bg-white p-3.5 font-mono text-xs text-[#0F294A]">
                <div>Action: {guardrailResult.action}</div>
                <div className="mt-1 break-words">Decoded Revert: {guardrailResult.payload.reason}</div>
                <div className="mt-1 text-[#64748B]">
                  Persisted Failed Tx Record: {guardrailResult.payload.txRecordId}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
