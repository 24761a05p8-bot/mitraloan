/**
 * Frozen MitraLoan Shared Domain Contracts (v1.0)
 * Owned by Technical Lead on branch `main`.
 */

export type UserRole = 'BORROWER' | 'LENDER' | 'ADMIN' | 'AUDITOR';

export type KycStatus = 'PENDING' | 'VERIFIED' | 'FAILED';

export type AccountStatus = 'ACTIVE' | 'PENDING' | 'REVOKED';

export interface VerifiableCredentialProof {
  type: 'Ed25519Signature2020';
  created: string;
  verificationMethod: string;
  proofPurpose: 'assertionMethod';
  proofValue: string;
}

export interface VerifiableCredentialSubject {
  id: string; // did:mitraloan:...
  role: UserRole;
  phoneNumber: string;
  kycStatus: KycStatus;
  syntheticPanRef: string | null;
  evmAddress: string;
}

export interface VerifiableCredential {
  '@context': string[];
  id: string;
  type: string[];
  issuer: string;
  issuanceDate: string;
  expirationDate?: string;
  credentialSubject: VerifiableCredentialSubject;
  proof: VerifiableCredentialProof;
}

export interface DemoUser {
  id: string;
  name: string;
  role: UserRole;
  phoneNumber: string;
  kycStatus: KycStatus;
  syntheticPanRef: string | null;
  did: string;
  evmAddress: string;
  hardhatAccountIndex: number;
  vc: VerifiableCredential | null;
  fullName?: string | null;
  dob?: string | null;
  email?: string | null;
  address?: string | null;
  maskedPan?: string | null;
  username?: string | null;
  accountCode?: string | null;
  accountStatus?: AccountStatus;
  mobileVerified?: boolean;
  panVerified?: boolean;
  hasPassword?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminAccountRecord extends DemoUser {
  accountCode: string;
  accountStatus: AccountStatus;
  mobileVerified: boolean;
  panVerified: boolean;
  hasPassword: boolean;
  signInMethod: 'Password + OTP' | 'Mobile OTP';
  hasVc: boolean;
}

export interface LoanProduct {
  id: string;
  name: string;
  description: string;
  minAmount: number;
  maxAmount: number;
  annualInterestRateBps: number;
  minTenureMonths: number;
  maxTenureMonths: number;
  active: boolean;
}

/**
 * Strictly 8 non-protected numeric underwriting features.
 * Protected attributes (age, gender, caste, religion, region) are excluded.
 */
export interface LoanNumericFeatures {
  monthlyIncome: number;
  monthlyExpenses: number;
  existingDebtObligations: number;
  requestedAmount: number;
  tenureMonths: number;
  businessVintageMonths: number;
  avgMonthlyDigitalTxnVolume: number;
  pastOnTimeRepaymentRatio: number;
}

export type LoanStatus =
  | 'SUBMITTED'
  | 'SCORED'
  | 'APPROVED'
  | 'REJECTED'
  | 'DISBURSED'
  | 'REPAYING'
  | 'REPAID'
  | 'DEFAULTED';

export interface LoanApplication {
  id: string;
  onChainLoanId: number | null;
  borrowerId: string;
  borrowerDid: string;
  borrowerEvmAddress: string;
  lenderId: string | null;
  productId: string;
  purpose: string;
  // 8 non-protected numeric features
  monthlyIncome: number;
  monthlyExpenses: number;
  existingDebtObligations: number;
  requestedAmount: number;
  tenureMonths: number;
  businessVintageMonths: number;
  avgMonthlyDigitalTxnVolume: number;
  pastOnTimeRepaymentRatio: number;
  // Lifecycle financial totals (excluded from Event #1 immutable hash)
  status: LoanStatus;
  disbursedAmount: number;
  interestAmount: number;
  totalDue: number;
  totalRepaid: number;
  applicationHash: string;
  createdAt: string;
  updatedAt: string;
}

export type RiskTier = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface RiskDriver {
  feature: keyof LoanNumericFeatures;
  label: string;
  impact: number;
  direction: 'INCREASES_RISK' | 'DECREASES_RISK';
  value: number;
}

export interface RiskAssessment {
  id: string;
  loanId: string;
  modelVersion: string;
  pdScore: number;
  creditScore: number;
  riskTier: RiskTier;
  anomalyFlag: boolean;
  topDrivers: RiskDriver[];
  explanationSummary: string;
  assessmentHash: string;
  assessedAt: string;
}

export type IpfsStorageBackend = 'KUBO' | 'LOCAL_BLOCKSTORE';

export interface DocumentRecord {
  id: string;
  loanId: string;
  uploaderId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  cid: string;
  storageBackend: IpfsStorageBackend;
  uploadedAt: string;
}

export type TransactionStatus = 'CONFIRMED' | 'FAILED' | 'PENDING';

export type TransactionType =
  | 'PARTICIPANT_REGISTER'
  | 'APPLICATION_SUBMIT'
  | 'RISK_ANCHOR'
  | 'DOCUMENT_ANCHOR'
  | 'LOAN_APPROVE'
  | 'LOAN_REJECT'
  | 'LOAN_DISBURSE'
  | 'LOAN_REPAY'
  | 'INVALID_ACTION_REVERT';

export interface TransactionRecord {
  id: string;
  loanId: string | null;
  actorId: string;
  actorAddress: string;
  txType: TransactionType;
  status: TransactionStatus;
  txHash: string | null;
  blockNumber: number | null;
  amount: number | null;
  errorName: string | null;
  errorReason: string | null;
  createdAt: string;
}

export type AuditEventType =
  | 'APPLICATION_SUBMITTED'
  | 'RISK_ASSESSED'
  | 'DOCUMENT_ANCHORED'
  | 'LENDER_DECISION'
  | 'LOAN_DISBURSED'
  | 'REPAYMENT_RECORDED'
  | 'LOAN_REPAID';

export interface AuditEvent {
  id: string;
  loanId: string;
  sequence: number;
  eventType: AuditEventType;
  offChainHash: string;
  onChainHash: string | null;
  txHash: string | null;
  blockNumber: number | null;
  actorDid: string;
  payloadSummary: string;
  timestamp: string;
}

export interface AuditEventVerification {
  sequence: number;
  eventType: AuditEventType;
  offChainHash: string;
  recomputedHash: string;
  onChainHash: string | null;
  matched: boolean;
  mismatchReason?: string;
}

export type VerificationStatus =
  | 'VERIFIED'
  | 'TAMPER_DETECTED'
  | 'MISSING_ONCHAIN_ANCHOR';

export interface VerificationReport {
  loanId: string;
  status: VerificationStatus;
  verifiedAt: string;
  totalEvents: number;
  verifiedEvents: number;
  tamperedEvents: number;
  events: AuditEventVerification[];
  summary: string;
}

export type InvalidActionType =
  | 'DISBURSE_UNAPPROVED'
  | 'OVER_REPAY'
  | 'BORROWER_APPROVE';

export interface SimulateInvalidActionResponse {
  reverted: true;
  errorName: string;
  reason: string;
  txRecordId: string;
}

export interface MlPredictResponse {
  pdScore: number;
  creditScore: number;
  riskTier: RiskTier;
  anomalyFlag: boolean;
  topDrivers: RiskDriver[];
  explanationSummary: string;
}
