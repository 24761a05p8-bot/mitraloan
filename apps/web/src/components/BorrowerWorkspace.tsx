import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AuditEvent,
  DemoUser,
  DocumentRecord,
  LoanApplication,
  LoanNumericFeatures,
  LoanProduct,
  LoanStatus,
  RiskAssessment,
  TransactionRecord,
} from '@mitraloan/shared';
import { ApiError, apiClient, formatINR, shortHash, type KycConfigResponse } from '../lib/api';
import { AiWaterfallChart } from './AiWaterfallChart';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  EyeIcon,
  EyeOffIcon,
  FileTextIcon,
  RefreshIcon,
  ShieldCheckIcon,
  UploadIcon,
  XIcon,
} from './Icons';
import { VcCard } from './VcCard';

interface BorrowerWorkspaceProps {
  token: string;
  user: DemoUser;
  onUserUpdated: (user: DemoUser) => void;
}

type BorrowerTab = 'OVERVIEW' | 'IDENTITY' | 'APPLY' | 'LOANS';

const STEPPER_STAGES: LoanStatus[] = [
  'SUBMITTED',
  'SCORED',
  'APPROVED',
  'DISBURSED',
  'REPAYING',
  'REPAID',
];

function statusPillClass(status: LoanStatus): string {
  switch (status) {
    case 'REPAID':
    case 'APPROVED':
      return 'bg-[#ECFDF5] text-[#10B981]';
    case 'DISBURSED':
    case 'REPAYING':
      return 'bg-[#1B4B9C]/10 text-[#1B4B9C]';
    case 'SCORED':
    case 'SUBMITTED':
      return 'bg-[#FFFBEB] text-[#F59E0B]';
    case 'REJECTED':
    case 'DEFAULTED':
      return 'bg-[#FEF2F2] text-[#EF4444]';
  }
}

export const BorrowerWorkspace: React.FC<BorrowerWorkspaceProps> = ({
  token,
  user,
  onUserUpdated,
}) => {
  const [activeTab, setActiveTab] = useState<BorrowerTab>('OVERVIEW');
  const [maskAmounts, setMaskAmounts] = useState(false);

  const [products, setProducts] = useState<LoanProduct[]>([]);
  const [loans, setLoans] = useState<LoanApplication[]>([]);
  const [selectedLoanId, setSelectedLoanId] = useState<string>('');
  const [selectedDetail, setSelectedDetail] = useState<{
    loan: LoanApplication;
    riskAssessment: RiskAssessment | null;
    documents: DocumentRecord[];
    transactions: TransactionRecord[];
    auditEvents: AuditEvent[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // KYC State
  const [kycConfig, setKycConfig] = useState<KycConfigResponse | null>(null);
  const [fullNameInput, setFullNameInput] = useState(user.name);
  const [panInput, setPanInput] = useState(user.syntheticPanRef ?? 'DEMO-PAN-1001');
  const [kycRegisteredName, setKycRegisteredName] = useState<string | null>(null);
  const [kycNameMatch, setKycNameMatch] = useState<boolean | null>(null);
  const [kycBusy, setKycBusy] = useState(false);
  const [kycAlert, setKycAlert] = useState<{ type: 'error' | 'success' | 'warn'; text: string } | null>(null);
  const [kycDocLoanId, setKycDocLoanId] = useState('');
  const [kycDocFile, setKycDocFile] = useState<File | null>(null);
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Apply Form State
  const [productId, setProductId] = useState('');
  const [purpose, setPurpose] = useState('Working capital inventory & digital POS upgrade');
  const [requestedAmount, setRequestedAmount] = useState(75000);
  const [tenureMonths, setTenureMonths] = useState(12);
  const [monthlyIncome, setMonthlyIncome] = useState(72000);
  const [monthlyExpenses, setMonthlyExpenses] = useState(32000);
  const [existingDebtObligations, setExistingDebtObligations] = useState(5000);
  const [businessVintageMonths, setBusinessVintageMonths] = useState(30);
  const [avgMonthlyDigitalTxnVolume, setAvgMonthlyDigitalTxnVolume] = useState(55000);
  const [pastOnTimeRepaymentRatio, setPastOnTimeRepaymentRatio] = useState(0.94);
  const [applyFile, setApplyFile] = useState<File | null>(null);
  const [submittingLoan, setSubmittingLoan] = useState(false);
  const [createdResult, setCreatedResult] = useState<{
    loan: LoanApplication;
    riskAssessment: RiskAssessment;
    auditEvents: AuditEvent[];
    document?: DocumentRecord;
  } | null>(null);

  // Repayment Modal State
  const [repayModalLoan, setRepayModalLoan] = useState<LoanApplication | null>(null);
  const [repayMode, setRepayMode] = useState<'FULL' | 'EMI' | 'CUSTOM'>('EMI');
  const [customRepayAmount, setCustomRepayAmount] = useState('');
  const [repaying, setRepaying] = useState(false);

  const hasInitializedRef = useRef(false);
  const selectedLoanIdRef = useRef('');
  const kycDocLoanIdRef = useRef('');
  selectedLoanIdRef.current = selectedLoanId;
  kycDocLoanIdRef.current = kycDocLoanId;

  const loadBorrowerData = useCallback(async () => {
    setLoading(true);
    try {
      const [prodRes, loanRes, kycCfg] = await Promise.all([
        apiClient.listProducts(),
        apiClient.listLoans({ borrowerId: user.id }),
        apiClient.getKycConfig().catch(() => null),
      ]);
      setProducts(prodRes.products);
      setLoans(loanRes.loans);
      if (kycCfg) {
        setKycConfig(kycCfg);
        if (kycCfg.liveApi && !user.syntheticPanRef) {
          setPanInput((prev) => (prev === 'DEMO-PAN-1001' ? '' : prev));
        }
      }

      const firstProd = prodRes.products[0];
      if (firstProd && !hasInitializedRef.current) {
        setProductId((prev) => prev || firstProd.id);
        setRequestedAmount(Math.min(firstProd.maxAmount, Math.max(firstProd.minAmount, 75000)));
        setTenureMonths(Math.min(firstProd.maxTenureMonths, Math.max(firstProd.minTenureMonths, 12)));
      }
      hasInitializedRef.current = true;

      const targetLoanId = selectedLoanIdRef.current || loanRes.loans[0]?.id || '';
      if (targetLoanId) {
        setSelectedLoanId(targetLoanId);
        if (!kycDocLoanIdRef.current) {
          setKycDocLoanId(targetLoanId);
        }
        const detail = await apiClient.getLoanDetail(targetLoanId);
        setSelectedDetail(detail);
      } else {
        setSelectedLoanId('');
        setSelectedDetail(null);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load borrower data.');
    } finally {
      setLoading(false);
    }
  }, [user.id, user.syntheticPanRef]);

  useEffect(() => {
    void loadBorrowerData();
  }, [loadBorrowerData]);

  const handleSelectLoan = async (id: string) => {
    setSelectedLoanId(id);
    try {
      const detail = await apiClient.getLoanDetail(id);
      setSelectedDetail(detail);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load loan details.');
    }
  };

  const activeProduct = useMemo(
    () => products.find((p) => p.id === productId) ?? products[0] ?? null,
    [products, productId]
  );

  useEffect(() => {
    if (!activeProduct) return;
    setRequestedAmount((prev) =>
      Math.min(activeProduct.maxAmount, Math.max(activeProduct.minAmount, prev))
    );
    setTenureMonths((prev) =>
      Math.min(activeProduct.maxTenureMonths, Math.max(activeProduct.minTenureMonths, prev))
    );
  }, [activeProduct]);

  const estimatedInterest = useMemo(() => {
    const bps = activeProduct?.annualInterestRateBps ?? 1200;
    return Math.round(requestedAmount * (bps / 10000) * (tenureMonths / 12));
  }, [activeProduct, requestedAmount, tenureMonths]);

  const estimatedTotalDue = requestedAmount + estimatedInterest;
  const estimatedEmi = Math.round(estimatedTotalDue / Math.max(1, tenureMonths));

  const activeRepayableLoan = useMemo(
    () => loans.find((l) => l.status === 'DISBURSED' || l.status === 'REPAYING') ?? null,
    [loans]
  );

  const activeBlockingLoan = useMemo(
    () =>
      loans.find(
        (l) => l.status !== 'REPAID' && l.status !== 'REJECTED' && l.status !== 'DEFAULTED'
      ) ?? null,
    [loans]
  );

  const totalPayable = useMemo(
    () =>
      loans
        .filter((l) => l.status === 'DISBURSED' || l.status === 'REPAYING' || l.status === 'APPROVED')
        .reduce((sum, l) => sum + Math.max(0, l.totalDue - l.totalRepaid), 0),
    [loans]
  );

  const displayMoney = (amount: number) => (maskAmounts ? '₹ •••••' : formatINR(amount));

  const handleKycSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setKycAlert(null);
    setKycBusy(true);
    try {
      const res = await apiClient.verifyKyc(token, panInput, fullNameInput);
      const refreshed = await apiClient.me(token);
      onUserUpdated(refreshed.user);
      setPanInput(res.syntheticPanRef);
      setKycRegisteredName(res.registeredName ?? null);
      setKycNameMatch(res.nameMatch ?? null);
      if (res.verified) {
        setKycAlert({
          type: 'success',
          text: `eKYC verified (${res.syntheticPanRef}) via ${res.provider ?? 'eKYC adapter'}. Fresh Digital Verifiable Credential issued.`,
        });
      } else {
        setKycAlert({
          type: 'warn',
          text: res.reason ?? `Verification status: ${res.kycStatus}`,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REAL_PII_BLOCKED') {
        setKycAlert({
          type: 'error',
          text: `REAL_PII_BLOCKED (HTTP 400): ${err.message}`,
        });
      } else {
        setKycAlert({
          type: 'error',
          text: err instanceof Error ? err.message : 'eKYC verification failed.',
        });
      }
    } finally {
      setKycBusy(false);
    }
  };

  const handleStandaloneUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!kycDocLoanId || !kycDocFile) return;
    setErrorBanner(null);
    setSuccessBanner(null);
    setUploadingDoc(true);
    try {
      const res = await apiClient.uploadDocument(token, kycDocLoanId, kycDocFile);
      setSuccessBanner(
        `Document pinned to ${res.document.storageBackend}: CID ${res.document.cid}`
      );
      setKycDocFile(null);
      await handleSelectLoan(kycDocLoanId);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleApplyLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProduct) return;
    setErrorBanner(null);
    setSuccessBanner(null);
    setCreatedResult(null);
    setSubmittingLoan(true);

    const features: LoanNumericFeatures = {
      monthlyIncome,
      monthlyExpenses,
      existingDebtObligations,
      requestedAmount,
      tenureMonths,
      businessVintageMonths,
      avgMonthlyDigitalTxnVolume,
      pastOnTimeRepaymentRatio,
    };

    try {
      const created = await apiClient.createLoan(token, {
        productId: activeProduct.id,
        purpose: purpose.trim(),
        features,
      });

      let uploadedDoc: DocumentRecord | undefined;
      if (applyFile) {
        const upRes = await apiClient.uploadDocument(token, created.loan.id, applyFile);
        uploadedDoc = upRes.document;
        setApplyFile(null);
      }

      setCreatedResult({
        loan: created.loan,
        riskAssessment: created.riskAssessment,
        auditEvents: created.auditEvents,
        document: uploadedDoc,
      });
      selectedLoanIdRef.current = created.loan.id;
      kycDocLoanIdRef.current = created.loan.id;
      setSelectedLoanId(created.loan.id);
      setKycDocLoanId(created.loan.id);
      setSuccessBanner(`Loan ${created.loan.id} submitted, AI-scored, and anchored on-chain.`);
      await loadBorrowerData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Loan application failed.');
    } finally {
      setSubmittingLoan(false);
    }
  };

  const openRepayModal = (loan: LoanApplication) => {
    const remaining = Math.max(0, loan.totalDue - loan.totalRepaid);
    const emi = Math.min(remaining, Math.max(1, Math.round(loan.totalDue / Math.max(1, loan.tenureMonths))));
    setRepayModalLoan(loan);
    setRepayMode('EMI');
    setCustomRepayAmount(String(emi));
  };

  const resolvedRepayAmount = useMemo(() => {
    if (!repayModalLoan) return 0;
    const remaining = Math.max(0, repayModalLoan.totalDue - repayModalLoan.totalRepaid);
    if (repayMode === 'FULL') return remaining;
    if (repayMode === 'EMI') {
      return Math.min(
        remaining,
        Math.max(1, Math.round(repayModalLoan.totalDue / Math.max(1, repayModalLoan.tenureMonths)))
      );
    }
    return Number(customRepayAmount) || 0;
  }, [repayModalLoan, repayMode, customRepayAmount]);

  const handleConfirmRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayModalLoan || resolvedRepayAmount <= 0) return;
    setErrorBanner(null);
    setSuccessBanner(null);
    setRepaying(true);
    try {
      const res = await apiClient.repayLoan(token, repayModalLoan.id, resolvedRepayAmount);
      setSuccessBanner(
        `Repayment of ${formatINR(resolvedRepayAmount)} confirmed. New status: ${res.loan.status}.`
      );
      setRepayModalLoan(null);
      await loadBorrowerData();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Repayment failed.');
    } finally {
      setRepaying(false);
    }
  };

  const tabs: Array<{ id: BorrowerTab; label: string }> = [
    { id: 'OVERVIEW', label: 'Overview' },
    { id: 'IDENTITY', label: 'Identity & KYC' },
    { id: 'APPLY', label: 'Apply for Loan' },
    { id: 'LOANS', label: 'My Loans & Repay' },
  ];

  const latestLoan = selectedDetail?.loan ?? loans[0] ?? null;
  const activeStepIdx = latestLoan ? STEPPER_STAGES.indexOf(latestLoan.status) : -1;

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

      {loading && loans.length === 0 ? (
        <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-8 text-center text-sm text-[#64748B]">
          Loading borrower workspace...
        </div>
      ) : null}

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'OVERVIEW' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 shadow-hero lg:col-span-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium uppercase tracking-wide text-[#64748B]">
                  Total Outstanding Payable
                </span>
                <button
                  type="button"
                  onClick={() => setMaskAmounts((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#0F294A] transition hover:border-[#1B4B9C]"
                >
                  {maskAmounts ? <EyeOffIcon className="h-3.5 w-3.5" /> : <EyeIcon className="h-3.5 w-3.5" />}
                  {maskAmounts ? 'Show Amounts' : 'Hide Amounts'}
                </button>
              </div>

              <div className="mt-3 font-display text-[32px] font-bold leading-[40px] text-[#0F294A] tabular-nums">
                {displayMoney(totalPayable)}
              </div>
              <p className="mt-1 text-xs text-[#64748B]">
                Across {loans.length} application{loans.length === 1 ? '' : 's'} · Hardhat Wallet{' '}
                <span className="font-mono text-[#0F294A]">{shortHash(user.evmAddress, 8, 6)}</span>
              </p>

              {latestLoan && (
                <div className="mt-6 border-t border-[#E2E8F0] pt-5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#0F294A]">
                      Latest Loan Progress ({latestLoan.id})
                    </span>
                    <span className={`rounded-full px-2.5 py-0.5 font-semibold ${statusPillClass(latestLoan.status)}`}>
                      {latestLoan.status}
                    </span>
                  </div>

                  {latestLoan.status === 'REJECTED' || latestLoan.status === 'DEFAULTED' ? (
                    <div className="mt-3 rounded-[12px] border border-[#EF4444]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#EF4444]">
                      Loan lifecycle closed in state: {latestLoan.status}
                    </div>
                  ) : (
                    <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {STEPPER_STAGES.map((stage, idx) => {
                        const completed = activeStepIdx >= idx;
                        return (
                          <div key={stage} className="text-center">
                            <div
                              className={`h-1.5 w-full rounded-full ${
                                completed ? 'bg-[#10B981]' : 'bg-[#E2E8F0]'
                              }`}
                            />
                            <div
                              className={`mt-1.5 text-[10px] font-semibold ${
                                completed ? 'text-[#0F294A]' : 'text-[#64748B]'
                              }`}
                            >
                              {stage}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between rounded-[16px] border border-[#E2E8F0] bg-white p-6">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F294A]">
                  Quick EMI Repayment
                </h2>
                {activeRepayableLoan ? (
                  <div className="mt-3 space-y-2.5">
                    <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5">
                      <div className="text-xs text-[#64748B]">
                        Loan {activeRepayableLoan.id} · Remaining Due
                      </div>
                      <div className="mt-1 font-display text-xl font-bold text-[#0F294A] tabular-nums">
                        {displayMoney(
                          Math.max(0, activeRepayableLoan.totalDue - activeRepayableLoan.totalRepaid)
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-[#64748B]">
                      Paid so far: {displayMoney(activeRepayableLoan.totalRepaid)} of{' '}
                      {displayMoney(activeRepayableLoan.totalDue)}
                    </p>
                  </div>
                ) : (
                  <p className="mt-2 text-xs leading-relaxed text-[#64748B]">
                    No disbursed loans currently awaiting EMI repayment. Apply for a new loan or inspect pending approvals.
                  </p>
                )}
              </div>

              <div className="mt-5 space-y-2.5">
                {activeRepayableLoan ? (
                  <button
                    type="button"
                    onClick={() => openRepayModal(activeRepayableLoan)}
                    className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E]"
                  >
                    Pay Installment
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setActiveTab('APPLY')}
                    className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E]"
                  >
                    Apply for Micro-Loan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('IDENTITY')}
                  className="h-10 w-full rounded-[12px] border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F294A] transition hover:border-[#1B4B9C]"
                >
                  Inspect eKYC &amp; Digital Credential
                </button>
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">Latest AI Credit Score</div>
              <div className="mt-1.5 font-display text-2xl font-bold text-[#0F294A] tabular-nums">
                {selectedDetail?.riskAssessment ? selectedDetail.riskAssessment.creditScore : '—'}
                <span className="ml-1 text-xs font-medium text-[#64748B]">/ 900</span>
              </div>
            </div>
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">ML Risk Tier</div>
              <div className="mt-1.5 font-display text-2xl font-bold text-[#0F294A]">
                {selectedDetail?.riskAssessment?.riskTier ?? 'Not Scored'}
              </div>
            </div>
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
              <div className="text-xs font-medium text-[#64748B]">Identity &amp; eKYC Trust</div>
              <div className="mt-1.5 flex items-center gap-2 font-display text-xl font-bold text-[#0F294A]">
                <span
                  className={
                    user.kycStatus === 'VERIFIED'
                      ? 'text-[#10B981]'
                      : user.kycStatus === 'FAILED'
                        ? 'text-[#EF4444]'
                        : 'text-[#F59E0B]'
                  }
                >
                  {user.kycStatus}
                </span>
                <span className="text-xs font-medium text-[#64748B]">
                  ({user.syntheticPanRef ?? 'No token'})
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: IDENTITY & KYC */}
      {activeTab === 'IDENTITY' && (
        <div className="space-y-6">
          {/* 3-Step eKYC Progress Header */}
          <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F294A]">
                  3-Step Identity &amp; PAN eKYC Workflow
                </h2>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  {kycConfig?.liveApi
                    ? 'Live PAN verification enabled: raw PAN is masked to XXXXX1234X before persistence.'
                    : 'Sandbox eKYC active: synthetic tokens validated and real PII strictly blocked.'}
                </p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  kycConfig?.liveApi
                    ? 'bg-[#ECFDF5] text-[#10B981]'
                    : 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#1B4B9C]'
                }`}
              >
                {kycConfig?.liveApi ? 'Live PAN API' : 'Sandbox eKYC'}
              </span>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              {[
                {
                  num: '1',
                  label: 'PAN & Profile Verification',
                  done: user.kycStatus === 'VERIFIED',
                },
                {
                  num: '2',
                  label: 'Live Match & IPFS Document',
                  done: Boolean(selectedDetail && selectedDetail.documents.length > 0),
                },
                {
                  num: '3',
                  label: 'Signed Digital Credential',
                  done: Boolean(user.vc && user.kycStatus === 'VERIFIED'),
                },
              ].map((s) => (
                <div
                  key={s.num}
                  className={`flex items-center gap-3 rounded-[12px] border p-3 ${
                    s.done
                      ? 'border-[#10B981]/40 bg-[#ECFDF5]/60'
                      : 'border-[#E2E8F0] bg-[#F8FAFC]'
                  }`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ${
                      s.done ? 'bg-[#10B981] text-white' : 'bg-[#1B4B9C] text-white'
                    }`}
                  >
                    {s.num}
                  </span>
                  <span className="text-xs font-semibold text-[#0F294A]">{s.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Step 1: PAN & Profile */}
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-[#0F294A]">
                  Step 1 · PAN &amp; Profile Verification
                </h3>
                <span className="rounded-full bg-[#ECFDF5] px-3 py-1 text-xs font-semibold text-[#10B981]">
                  {kycConfig?.liveApi ? 'Masked Storage Only' : 'Zero-PII Enforced'}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-[#64748B]">
                {kycConfig?.liveApi ? (
                  'Enter your 10-character PAN (AAAAA9999A) and legal name for official API verification. Only XXXXX1234X is retained.'
                ) : (
                  <>
                    Enter synthetic token <code className="font-mono text-[#0F294A]">DEMO-PAN-1001</code> (pass) or{' '}
                    <code className="font-mono text-[#0F294A]">DEMO-PAN-FAIL</code> (fail). Real PAN/Aadhaar returns{' '}
                    <code className="font-mono text-[#EF4444]">400 REAL_PII_BLOCKED</code>.
                  </>
                )}
              </p>

              <form onSubmit={handleKycSubmit} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">
                    Applicant Name (for PAN match)
                  </label>
                  <input
                    type="text"
                    value={fullNameInput}
                    onChange={(e) => setFullNameInput(e.target.value)}
                    placeholder="Full Legal or Business Name"
                    className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">
                    {kycConfig?.liveApi ? 'PAN Number (AAAAA9999A)' : 'Synthetic PAN Reference'}
                  </label>
                  <input
                    type="text"
                    value={panInput}
                    onChange={(e) => setPanInput(e.target.value.toUpperCase())}
                    placeholder={kycConfig?.liveApi ? 'ABCDE1234F' : 'DEMO-PAN-1001'}
                    className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 font-mono text-sm uppercase text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                    required
                  />
                </div>

                {!kycConfig?.liveApi && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setPanInput('DEMO-PAN-1001')}
                      className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#0F294A] hover:border-[#1B4B9C]"
                    >
                      Fill DEMO-PAN-1001
                    </button>
                    <button
                      type="button"
                      onClick={() => setPanInput('DEMO-PAN-FAIL')}
                      className="rounded-full border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1 text-xs font-medium text-[#0F294A] hover:border-[#F59E0B]"
                    >
                      Fill DEMO-PAN-FAIL
                    </button>
                    <button
                      type="button"
                      onClick={() => setPanInput('ABCDE1234F')}
                      className="rounded-full border border-[#EF4444]/30 bg-[#FEF2F2] px-3 py-1 text-xs font-medium text-[#EF4444]"
                    >
                      Test Real PAN Block
                    </button>
                  </div>
                )}

                {kycAlert && (
                  <div
                    className={`rounded-[12px] border p-3.5 text-xs font-medium ${
                      kycAlert.type === 'success'
                        ? 'border-[#10B981]/30 bg-[#ECFDF5] text-[#0F294A]'
                        : kycAlert.type === 'warn'
                          ? 'border-[#F59E0B]/30 bg-[#FFFBEB] text-[#F59E0B]'
                          : 'border-[#EF4444]/30 bg-[#FEF2F2] text-[#EF4444]'
                    }`}
                  >
                    {kycAlert.text}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={kycBusy}
                  className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                >
                  {kycBusy
                    ? 'Verifying Identity...'
                    : kycConfig?.liveApi
                      ? 'Verify PAN & Issue VC'
                      : 'Verify Synthetic eKYC'}
                </button>
              </form>
            </div>

            {/* Step 2: Live Verification & IPFS Document Upload */}
            <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
              <h3 className="font-display text-base font-semibold text-[#0F294A]">
                Step 2 · Verification Status &amp; IPFS Document Anchor
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <div className="text-[11px] font-medium text-[#64748B]">Stored PAN Reference</div>
                  <div className="mt-1 font-mono text-xs font-semibold text-[#0F294A]">
                    {user.syntheticPanRef ?? 'Pending verification'}
                  </div>
                </div>
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                  <div className="text-[11px] font-medium text-[#64748B]">eKYC Status</div>
                  <div className="mt-1 text-xs font-bold text-[#0F294A]">
                    {user.kycStatus}
                    {kycNameMatch !== null && (
                      <span className="ml-1.5 font-normal text-[#64748B]">
                        ({kycNameMatch ? 'Name Match' : 'Name Mismatch'})
                      </span>
                    )}
                  </div>
                  {kycRegisteredName && (
                    <div className="mt-0.5 truncate text-[11px] text-[#64748B]">
                      Registered: {kycRegisteredName}
                    </div>
                  )}
                </div>
              </div>

              <p className="mt-4 text-xs text-[#64748B]">
                Upload supporting proof (PDF, TXT, or JSON up to 5 MB) to Kubo IPFS / CIDv1 blockstore and anchor its SHA-256 on Hardhat.
              </p>

              <form onSubmit={handleStandaloneUpload} className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">
                    Select Loan Application
                  </label>
                  <select
                    value={kycDocLoanId}
                    onChange={(e) => setKycDocLoanId(e.target.value)}
                    className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                  >
                    <option value="">Select a loan...</option>
                    {loans.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.id} — {formatINR(l.requestedAmount)} ({l.status})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">
                    Proof Document (PDF / TXT / JSON)
                  </label>
                  <input
                    type="file"
                    accept=".pdf,.txt,.json,application/pdf,text/plain,application/json"
                    onChange={(e) => setKycDocFile(e.target.files?.[0] ?? null)}
                    className="mt-2 block w-full rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs text-[#0F294A] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1B4B9C] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                  />
                </div>

                <button
                  type="submit"
                  disabled={uploadingDoc || !kycDocLoanId || !kycDocFile}
                  className="inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
                >
                  <UploadIcon className="h-4 w-4" />
                  {uploadingDoc ? 'Pinning to IPFS...' : 'Pin Document & Anchor Hash'}
                </button>
              </form>
            </div>
          </div>

          <VcCard vc={user.vc} title="Step 3 · Your Signed Digital Verifiable Credential" />
        </div>
      )}

      {/* TAB 3: APPLY FOR LOAN */}
      {activeTab === 'APPLY' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            <form
              onSubmit={handleApplyLoan}
              className="space-y-5 rounded-[16px] border border-[#E2E8F0] bg-white p-6 lg:col-span-7"
            >
              <div>
                <h2 className="font-display text-base font-semibold text-[#0F294A]">
                  New Micro-Loan Application
                </h2>
                <p className="mt-1 text-xs text-[#64748B]">
                  Strictly 8 non-protected numeric underwriting features — zero demographic attributes collected.
                </p>
              </div>

              {activeBlockingLoan && (
                <div className="flex items-start gap-2.5 rounded-[12px] border border-[#F59E0B]/40 bg-[#FFFBEB] p-3.5 text-xs font-medium text-[#0F294A]">
                  <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                  <div>
                    <span className="font-semibold text-[#B45309]">
                      Active Loan Exists ({activeBlockingLoan.id} · {activeBlockingLoan.status}):
                    </span>{' '}
                    Complete repayment or wait for resolution before applying for a new loan.
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#0F294A]">Loan Product</label>
                <select
                  value={productId}
                  onChange={(e) => setProductId(e.target.value)}
                  className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({(p.annualInterestRateBps / 100).toFixed(1)}% APR · {formatINR(p.minAmount)}–{formatINR(p.maxAmount)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#0F294A]">Requested Amount</label>
                  <span className="font-display text-lg font-bold text-[#1B4B9C] tabular-nums">
                    {formatINR(requestedAmount)}
                  </span>
                </div>
                <input
                  type="range"
                  min={activeProduct?.minAmount ?? 10000}
                  max={activeProduct?.maxAmount ?? 250000}
                  step={5000}
                  value={requestedAmount}
                  onChange={(e) => setRequestedAmount(Number(e.target.value))}
                  className="brand-slider mt-3 w-full cursor-pointer"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[#64748B] tabular-nums">
                  <span>{formatINR(activeProduct?.minAmount ?? 10000)}</span>
                  <span>{formatINR(activeProduct?.maxAmount ?? 250000)}</span>
                </div>
              </div>

              <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#0F294A]">Loan Tenure</label>
                  <span className="font-display text-lg font-bold text-[#1B4B9C] tabular-nums">
                    {tenureMonths} Months
                  </span>
                </div>
                <input
                  type="range"
                  min={activeProduct?.minTenureMonths ?? 3}
                  max={activeProduct?.maxTenureMonths ?? 36}
                  step={1}
                  value={tenureMonths}
                  onChange={(e) => setTenureMonths(Number(e.target.value))}
                  className="brand-slider mt-3 w-full cursor-pointer"
                />
                <div className="mt-1 flex justify-between text-[11px] text-[#64748B] tabular-nums">
                  <span>{activeProduct?.minTenureMonths ?? 3} mo</span>
                  <span>{activeProduct?.maxTenureMonths ?? 36} mo</span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0F294A]">Loan Purpose</label>
                <input
                  type="text"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  minLength={3}
                  maxLength={240}
                  required
                  className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] bg-white px-4 text-sm text-[#0F294A] outline-none focus:border-[#1B4B9C]"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">Monthly Income (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={monthlyIncome}
                    onChange={(e) => setMonthlyIncome(Number(e.target.value))}
                    className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm tabular-nums outline-none focus:border-[#1B4B9C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">Monthly Expenses (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={monthlyExpenses}
                    onChange={(e) => setMonthlyExpenses(Number(e.target.value))}
                    className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm tabular-nums outline-none focus:border-[#1B4B9C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">Existing Debt EMIs (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={existingDebtObligations}
                    onChange={(e) => setExistingDebtObligations(Number(e.target.value))}
                    className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm tabular-nums outline-none focus:border-[#1B4B9C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">Business Vintage (Months)</label>
                  <input
                    type="number"
                    min={0}
                    value={businessVintageMonths}
                    onChange={(e) => setBusinessVintageMonths(Number(e.target.value))}
                    className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm tabular-nums outline-none focus:border-[#1B4B9C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">Avg Digital Txn Vol (₹)</label>
                  <input
                    type="number"
                    min={0}
                    value={avgMonthlyDigitalTxnVolume}
                    onChange={(e) => setAvgMonthlyDigitalTxnVolume(Number(e.target.value))}
                    className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm tabular-nums outline-none focus:border-[#1B4B9C]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">On-Time Repayment Ratio (0–1)</label>
                  <input
                    type="number"
                    min={0}
                    max={1}
                    step={0.01}
                    value={pastOnTimeRepaymentRatio}
                    onChange={(e) => setPastOnTimeRepaymentRatio(Number(e.target.value))}
                    className="mt-1.5 h-11 w-full rounded-[12px] border border-[#E2E8F0] px-3.5 text-sm tabular-nums outline-none focus:border-[#1B4B9C]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#0F294A]">
                  Attach Synthetic Proof Document (Optional · PDF/TXT/JSON, max 5 MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.txt,.json,application/pdf,text/plain,application/json"
                  onChange={(e) => setApplyFile(e.target.files?.[0] ?? null)}
                  className="mt-2 block w-full rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-xs text-[#0F294A] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1B4B9C] file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                />
              </div>

              <button
                type="submit"
                disabled={submittingLoan || Boolean(activeBlockingLoan)}
                className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {activeBlockingLoan
                  ? `Active Loan (${activeBlockingLoan.id}) Must Be Closed First`
                  : submittingLoan
                    ? 'Running ML Scoring & Anchoring On-Chain...'
                    : 'Submit Application & Score Risk'}
              </button>
            </form>

            <div className="space-y-6 lg:col-span-5">
              <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 shadow-hero">
                <h3 className="font-display text-base font-semibold text-[#0F294A]">
                  Live Simulated EMI Preview
                </h3>
                <div className="mt-4 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <div className="text-xs font-medium text-[#64748B]">Estimated Monthly EMI</div>
                  <div className="mt-1 font-display text-3xl font-bold text-[#0F294A] tabular-nums">
                    {formatINR(estimatedEmi)}
                    <span className="ml-1 text-xs font-medium text-[#64748B]">/ mo</span>
                  </div>
                </div>
                <dl className="mt-4 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">Principal Amount</dt>
                    <dd className="font-semibold text-[#0F294A] tabular-nums">{formatINR(requestedAmount)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#64748B]">
                      Simple Interest ({((activeProduct?.annualInterestRateBps ?? 1200) / 100).toFixed(1)}% APR)
                    </dt>
                    <dd className="font-semibold text-[#0F294A] tabular-nums">{formatINR(estimatedInterest)}</dd>
                  </div>
                  <div className="flex justify-between border-t border-[#E2E8F0] pt-2.5 text-sm">
                    <dt className="font-semibold text-[#0F294A]">Total Repayment Due</dt>
                    <dd className="font-display font-bold text-[#1B4B9C] tabular-nums">{formatINR(estimatedTotalDue)}</dd>
                  </div>
                </dl>
              </div>

              {createdResult && (
                <div className="space-y-4">
                  <div className="rounded-[16px] border border-[#10B981]/40 bg-[#ECFDF5] p-5">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#0F294A]">
                      <ShieldCheckIcon className="h-5 w-5 text-[#10B981]" />
                      Application Anchored ({createdResult.loan.id})
                    </div>
                    <div className="mt-3 space-y-1.5 text-xs text-[#0F294A]">
                      <div>
                        On-Chain Loan ID:{' '}
                        <span className="font-mono font-semibold tabular-nums">
                          #{createdResult.loan.onChainLoanId ?? 'Pending Hardhat'}
                        </span>
                      </div>
                      <div className="truncate font-mono">
                        Event #1 Hash: {createdResult.loan.applicationHash}
                      </div>
                      {createdResult.auditEvents[0]?.txHash && (
                        <div className="truncate font-mono">
                          Tx Hash: {createdResult.auditEvents[0].txHash}
                        </div>
                      )}
                      {createdResult.document && (
                        <div className="truncate font-mono text-[#10B981]">
                          IPFS CID: {createdResult.document.cid}
                        </div>
                      )}
                    </div>
                  </div>
                  <AiWaterfallChart assessment={createdResult.riskAssessment} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: MY LOANS & REPAY */}
      {activeTab === 'LOANS' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h2 className="font-display text-base font-semibold text-[#0F294A]">
                  Your Applications ({loans.length})
                </h2>
                <button
                  type="button"
                  onClick={() => void loadBorrowerData()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4B9C] hover:underline"
                >
                  <RefreshIcon className="h-3.5 w-3.5" />
                  Refresh
                </button>
              </div>

              {loans.map((l) => {
                const selected = l.id === selectedLoanId;
                return (
                  <div
                    key={l.id}
                    onClick={() => void handleSelectLoan(l.id)}
                    className={`cursor-pointer rounded-[16px] border bg-white p-4 transition ${
                      selected ? 'border-[#1B4B9C] shadow-hero' : 'border-[#E2E8F0] hover:border-[#64748B]'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-[#1B4B9C]">{l.id}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusPillClass(l.status)}`}>
                        {l.status}
                      </span>
                    </div>
                    <p className="mt-1.5 text-sm font-medium text-[#0F294A]">{l.purpose}</p>
                    <div className="mt-3 flex items-center justify-between text-xs text-[#64748B] tabular-nums">
                      <span>Requested: {displayMoney(l.requestedAmount)}</span>
                      <span>
                        Paid: {displayMoney(l.totalRepaid)} / {displayMoney(l.totalDue)}
                      </span>
                    </div>
                  </div>
                );
              })}

              {loans.length === 0 && (
                <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6 text-center text-xs text-[#64748B]">
                  No loan applications found yet. Switch to Apply for Loan to submit your first application.
                </div>
              )}
            </div>

            <div className="space-y-6 lg:col-span-7">
              {selectedDetail ? (
                <>
                  <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <span className="font-mono text-xs font-semibold text-[#1B4B9C]">
                          {selectedDetail.loan.id} · On-Chain #{selectedDetail.loan.onChainLoanId ?? 'N/A'}
                        </span>
                        <h3 className="mt-1 font-display text-lg font-semibold text-[#0F294A]">
                          {selectedDetail.loan.purpose}
                        </h3>
                      </div>
                      {(selectedDetail.loan.status === 'DISBURSED' ||
                        selectedDetail.loan.status === 'REPAYING') && (
                        <button
                          type="button"
                          onClick={() => openRepayModal(selectedDetail.loan)}
                          className="h-11 rounded-[12px] bg-[#1B4B9C] px-5 font-display text-xs font-semibold text-white transition hover:bg-[#153C7E]"
                        >
                          Make Repayment
                        </button>
                      )}
                    </div>

                    <div className="mt-5 grid gap-3 sm:grid-cols-4">
                      <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] text-[#64748B]">Principal</div>
                        <div className="mt-1 font-display text-sm font-bold text-[#0F294A] tabular-nums">
                          {displayMoney(selectedDetail.loan.requestedAmount)}
                        </div>
                      </div>
                      <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] text-[#64748B]">Interest</div>
                        <div className="mt-1 font-display text-sm font-bold text-[#0F294A] tabular-nums">
                          {displayMoney(selectedDetail.loan.interestAmount)}
                        </div>
                      </div>
                      <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-3">
                        <div className="text-[11px] text-[#64748B]">Total Due</div>
                        <div className="mt-1 font-display text-sm font-bold text-[#0F294A] tabular-nums">
                          {displayMoney(selectedDetail.loan.totalDue)}
                        </div>
                      </div>
                      <div className="rounded-[12px] border border-[#E2E8F0] bg-[#ECFDF5] p-3">
                        <div className="text-[11px] text-[#10B981]">Total Repaid</div>
                        <div className="mt-1 font-display text-sm font-bold text-[#10B981] tabular-nums">
                          {displayMoney(selectedDetail.loan.totalRepaid)}
                        </div>
                      </div>
                    </div>

                    {selectedDetail.documents.length > 0 && (
                      <div className="mt-5 border-t border-[#E2E8F0] pt-4">
                        <div className="text-xs font-semibold text-[#0F294A]">
                          Pinned IPFS Documents ({selectedDetail.documents.length})
                        </div>
                        <div className="mt-2 space-y-2">
                          {selectedDetail.documents.map((doc) => (
                            <div
                              key={doc.id}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                            >
                              <div className="flex items-center gap-2">
                                <FileTextIcon className="h-4 w-4 text-[#1B4B9C]" />
                                <span className="font-medium text-[#0F294A]">{doc.fileName}</span>
                                <span className="font-mono text-[11px] text-[#64748B]">{shortHash(doc.cid, 12, 8)}</span>
                              </div>
                              <a
                                href={apiClient.getDocumentRawUrl(doc.cid)}
                                target="_blank"
                                rel="noreferrer"
                                className="font-semibold text-[#1B4B9C] hover:underline"
                              >
                                Download Verified
                              </a>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-[16px] border border-[#E2E8F0] bg-white p-6">
                    <h3 className="font-display text-base font-semibold text-[#0F294A]">
                      On-Chain &amp; Guardrail Transaction History
                    </h3>
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                            <th className="pb-2.5 font-medium">Type</th>
                            <th className="pb-2.5 font-medium">Status</th>
                            <th className="pb-2.5 font-medium">Amount</th>
                            <th className="pb-2.5 font-medium">Tx Hash / Error</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E2E8F0]">
                          {selectedDetail.transactions.map((tx) => {
                            const isFailed = tx.status === 'FAILED';
                            return (
                              <tr key={tx.id} className={isFailed ? 'bg-[#FEF2F2]/60' : ''}>
                                <td className="py-2.5 font-medium text-[#0F294A]">{tx.txType}</td>
                                <td className="py-2.5">
                                  <span
                                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                      isFailed
                                        ? 'bg-[#FEF2F2] text-[#EF4444]'
                                        : tx.status === 'CONFIRMED'
                                          ? 'bg-[#ECFDF5] text-[#10B981]'
                                          : 'bg-[#FFFBEB] text-[#F59E0B]'
                                    }`}
                                  >
                                    {tx.status}
                                  </span>
                                </td>
                                <td className="py-2.5 tabular-nums text-[#0F294A]">
                                  {tx.amount !== null ? displayMoney(tx.amount) : '—'}
                                </td>
                                <td className="py-2.5 font-mono text-[11px]">
                                  {isFailed ? (
                                    <span className="font-semibold text-[#EF4444]">
                                      {tx.errorName}: {tx.errorReason}
                                    </span>
                                  ) : (
                                    <span className="text-[#64748B]">{shortHash(tx.txHash, 12, 8)}</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {repayModalLoan && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F294A]/40 px-4">
          <div className="w-full max-w-md rounded-[16px] border border-[#E2E8F0] bg-white p-6 shadow-hero">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-semibold text-[#0F294A]">
                Repay Loan {repayModalLoan.id}
              </h3>
              <button
                type="button"
                onClick={() => setRepayModalLoan(null)}
                className="rounded-lg p-1 text-[#64748B] hover:bg-[#F8FAFC]"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-[#64748B]">
              Remaining balance:{' '}
              <span className="font-semibold text-[#0F294A] tabular-nums">
                {formatINR(Math.max(0, repayModalLoan.totalDue - repayModalLoan.totalRepaid))}
              </span>
            </p>

            <form onSubmit={handleConfirmRepay} className="mt-5 space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'EMI', label: 'Monthly EMI' },
                    { id: 'FULL', label: 'Full Payoff' },
                    { id: 'CUSTOM', label: 'Custom ₹' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setRepayMode(opt.id)}
                    className={`rounded-[12px] border py-2.5 text-xs font-semibold transition ${
                      repayMode === opt.id
                        ? 'border-[#1B4B9C] bg-[#1B4B9C]/5 text-[#1B4B9C]'
                        : 'border-[#E2E8F0] text-[#64748B] hover:text-[#0F294A]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {repayMode === 'CUSTOM' ? (
                <div>
                  <label className="block text-xs font-medium text-[#0F294A]">Custom Amount (₹)</label>
                  <input
                    type="number"
                    min={1}
                    max={Math.max(1, repayModalLoan.totalDue - repayModalLoan.totalRepaid)}
                    value={customRepayAmount}
                    onChange={(e) => setCustomRepayAmount(e.target.value)}
                    className="mt-2 h-[52px] w-full rounded-[12px] border border-[#E2E8F0] px-4 text-sm font-semibold tabular-nums outline-none focus:border-[#1B4B9C]"
                    required
                  />
                </div>
              ) : (
                <div className="rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                  <div className="text-xs text-[#64748B]">Simulated Repayment Amount</div>
                  <div className="mt-1 font-display text-2xl font-bold text-[#0F294A] tabular-nums">
                    {formatINR(resolvedRepayAmount)}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={repaying || resolvedRepayAmount <= 0}
                className="h-[52px] w-full rounded-[12px] bg-[#1B4B9C] font-display text-sm font-semibold text-white transition hover:bg-[#153C7E] disabled:opacity-60"
              >
                {repaying ? 'Settling On-Chain Repayment...' : `Confirm Repayment (${formatINR(resolvedRepayAmount)})`}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
