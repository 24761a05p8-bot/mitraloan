import type { Database } from 'sql.js';
import type {
  AuditEvent,
  DemoUser,
  DocumentRecord,
  LoanApplication,
  LoanProduct,
  RiskAssessment,
  TransactionRecord,
  UserRole,
  VerifiableCredential,
} from '@mitraloan/shared';
import { execSql, queryAll, queryOne } from './sqlite.js';

export function mapUserRow(row: Record<string, unknown>): DemoUser {
  return {
    id: String(row.id),
    name: String(row.name),
    role: String(row.role) as UserRole,
    phoneNumber: String(row.phone_number),
    kycStatus: String(row.kyc_status) as DemoUser['kycStatus'],
    syntheticPanRef: row.synthetic_pan_ref ? String(row.synthetic_pan_ref) : null,
    did: String(row.did),
    evmAddress: String(row.evm_address),
    hardhatAccountIndex: Number(row.hardhat_account_index),
    vc: row.vc_json ? (JSON.parse(String(row.vc_json)) as VerifiableCredential) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapProductRow(row: Record<string, unknown>): LoanProduct {
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    minAmount: Number(row.min_amount),
    maxAmount: Number(row.max_amount),
    annualInterestRateBps: Number(row.annual_interest_rate_bps),
    minTenureMonths: Number(row.min_tenure_months),
    maxTenureMonths: Number(row.max_tenure_months),
    active: Boolean(row.active),
  };
}

export function mapLoanRow(row: Record<string, unknown>): LoanApplication {
  return {
    id: String(row.id),
    onChainLoanId: row.on_chain_loan_id !== null && row.on_chain_loan_id !== undefined
      ? Number(row.on_chain_loan_id)
      : null,
    borrowerId: String(row.borrower_id),
    borrowerDid: String(row.borrower_did),
    borrowerEvmAddress: String(row.borrower_evm_address),
    lenderId: row.lender_id ? String(row.lender_id) : null,
    productId: String(row.product_id),
    purpose: String(row.purpose),
    monthlyIncome: Number(row.monthly_income),
    monthlyExpenses: Number(row.monthly_expenses),
    existingDebtObligations: Number(row.existing_debt_obligations),
    requestedAmount: Number(row.requested_amount),
    tenureMonths: Number(row.tenure_months),
    businessVintageMonths: Number(row.business_vintage_months),
    avgMonthlyDigitalTxnVolume: Number(row.avg_monthly_digital_txn_volume),
    pastOnTimeRepaymentRatio: Number(row.past_on_time_repayment_ratio),
    status: String(row.status) as LoanApplication['status'],
    disbursedAmount: Number(row.disbursed_amount),
    interestAmount: Number(row.interest_amount),
    totalDue: Number(row.total_due),
    totalRepaid: Number(row.total_repaid),
    applicationHash: String(row.application_hash),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapRiskRow(row: Record<string, unknown>): RiskAssessment {
  return {
    id: String(row.id),
    loanId: String(row.loan_id),
    modelVersion: String(row.model_version),
    pdScore: Number(row.pd_score),
    creditScore: Number(row.credit_score),
    riskTier: String(row.risk_tier) as RiskAssessment['riskTier'],
    anomalyFlag: Boolean(row.anomaly_flag),
    topDrivers: JSON.parse(String(row.top_drivers_json)),
    explanationSummary: String(row.explanation_summary),
    assessmentHash: String(row.assessment_hash),
    assessedAt: String(row.assessed_at),
  };
}

export function mapDocumentRow(row: Record<string, unknown>): DocumentRecord {
  return {
    id: String(row.id),
    loanId: String(row.loan_id),
    uploaderId: String(row.uploader_id),
    fileName: String(row.file_name),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    sha256: String(row.sha256),
    cid: String(row.cid),
    storageBackend: String(row.storage_backend) as DocumentRecord['storageBackend'],
    uploadedAt: String(row.uploaded_at),
  };
}

export function mapTransactionRow(row: Record<string, unknown>): TransactionRecord {
  return {
    id: String(row.id),
    loanId: row.loan_id ? String(row.loan_id) : null,
    actorId: String(row.actor_id),
    actorAddress: String(row.actor_address),
    txType: String(row.tx_type) as TransactionRecord['txType'],
    status: String(row.status) as TransactionRecord['status'],
    txHash: row.tx_hash ? String(row.tx_hash) : null,
    blockNumber: row.block_number !== null && row.block_number !== undefined
      ? Number(row.block_number)
      : null,
    amount: row.amount !== null && row.amount !== undefined ? Number(row.amount) : null,
    errorName: row.error_name ? String(row.error_name) : null,
    errorReason: row.error_reason ? String(row.error_reason) : null,
    createdAt: String(row.created_at),
  };
}

export function mapAuditRow(row: Record<string, unknown>): AuditEvent {
  return {
    id: String(row.id),
    loanId: String(row.loan_id),
    sequence: Number(row.sequence),
    eventType: String(row.event_type) as AuditEvent['eventType'],
    offChainHash: String(row.off_chain_hash),
    onChainHash: row.on_chain_hash ? String(row.on_chain_hash) : null,
    txHash: row.tx_hash ? String(row.tx_hash) : null,
    blockNumber: row.block_number !== null && row.block_number !== undefined
      ? Number(row.block_number)
      : null,
    actorDid: String(row.actor_did),
    payloadSummary: String(row.payload_summary),
    timestamp: String(row.timestamp),
  };
}

export function getNextAvailableHardhatIndex(db: Database): number | null {
  const rows = queryAll<{ hardhat_account_index: number }>(
    db,
    'SELECT hardhat_account_index FROM users WHERE hardhat_account_index >= 4 AND hardhat_account_index <= 19'
  );
  const used = new Set(rows.map((r) => Number(r.hardhat_account_index)));
  for (let i = 4; i <= 19; i++) {
    if (!used.has(i)) return i;
  }
  return null;
}

export function getNextAuditSequence(db: Database, loanId: string): number {
  const row = queryOne<{ max_seq: number | null }>(
    db,
    'SELECT MAX(sequence) as max_seq FROM audit_events WHERE loan_id = ?',
    [loanId]
  );
  return row && row.max_seq !== null ? Number(row.max_seq) + 1 : 1;
}

export function insertTransaction(db: Database, tx: TransactionRecord): void {
  execSql(
    db,
    `INSERT INTO transactions (id, loan_id, actor_id, actor_address, tx_type, status, tx_hash, block_number, amount, error_name, error_reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tx.id,
      tx.loanId,
      tx.actorId,
      tx.actorAddress,
      tx.txType,
      tx.status,
      tx.txHash,
      tx.blockNumber,
      tx.amount,
      tx.errorName,
      tx.errorReason,
      tx.createdAt,
    ]
  );
}

export function insertAuditEvent(db: Database, ev: AuditEvent): void {
  execSql(
    db,
    `INSERT INTO audit_events (id, loan_id, sequence, event_type, off_chain_hash, on_chain_hash, tx_hash, block_number, actor_did, payload_summary, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ev.id,
      ev.loanId,
      ev.sequence,
      ev.eventType,
      ev.offChainHash,
      ev.onChainHash,
      ev.txHash,
      ev.blockNumber,
      ev.actorDid,
      ev.payloadSummary,
      ev.timestamp,
    ]
  );
}

export interface OtpCodeRecord {
  phoneNumber: string;
  otpHash: string;
  expiresAt: number;
  attempts: number;
  used: boolean;
}

export function upsertOtpCode(
  db: Database,
  phoneNumber: string,
  otpHash: string,
  expiresAt: number
): void {
  execSql(
    db,
    `INSERT INTO otp_codes (phone_number, otp, otp_hash, expires_at, attempts, used)
     VALUES (?, '', ?, ?, 0, 0)
     ON CONFLICT(phone_number) DO UPDATE SET
       otp = '',
       otp_hash = excluded.otp_hash,
       expires_at = excluded.expires_at,
       attempts = 0,
       used = 0`,
    [phoneNumber, otpHash, expiresAt]
  );
}

export function getOtpCode(db: Database, phoneNumber: string): OtpCodeRecord | null {
  const row = queryOne<{
    phone_number: string;
    otp_hash: string;
    expires_at: number;
    attempts: number;
    used: number;
  }>(
    db,
    'SELECT phone_number, otp_hash, expires_at, attempts, used FROM otp_codes WHERE phone_number = ?',
    [phoneNumber]
  );
  if (!row) return null;
  return {
    phoneNumber: String(row.phone_number),
    otpHash: String(row.otp_hash),
    expiresAt: Number(row.expires_at),
    attempts: Number(row.attempts ?? 0),
    used: Boolean(row.used),
  };
}

export function incrementOtpAttempts(db: Database, phoneNumber: string): void {
  execSql(
    db,
    'UPDATE otp_codes SET attempts = attempts + 1 WHERE phone_number = ?',
    [phoneNumber]
  );
}

export function markOtpUsed(db: Database, phoneNumber: string): void {
  execSql(
    db,
    'UPDATE otp_codes SET used = 1 WHERE phone_number = ?',
    [phoneNumber]
  );
}

export function findUserByPhone(db: Database, phoneNumber: string): DemoUser | null {
  const row = queryOne(db, 'SELECT * FROM users WHERE phone_number = ?', [phoneNumber]);
  return row ? mapUserRow(row) : null;
}

export function findUserById(db: Database, userId: string): DemoUser | null {
  const row = queryOne(db, 'SELECT * FROM users WHERE id = ?', [userId]);
  return row ? mapUserRow(row) : null;
}

export function insertUser(db: Database, user: DemoUser): void {
  execSql(
    db,
    `INSERT INTO users (id, name, role, phone_number, kyc_status, synthetic_pan_ref, did, evm_address, hardhat_account_index, vc_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      user.id,
      user.name,
      user.role,
      user.phoneNumber,
      user.kycStatus,
      user.syntheticPanRef,
      user.did,
      user.evmAddress,
      user.hardhatAccountIndex,
      user.vc ? JSON.stringify(user.vc) : null,
      user.createdAt,
      user.updatedAt,
    ]
  );
}

export function updateUserRoleAndVc(
  db: Database,
  userId: string,
  role: UserRole,
  vc: VerifiableCredential | null,
  updatedAt: string
): void {
  execSql(
    db,
    'UPDATE users SET role = ?, vc_json = ?, updated_at = ? WHERE id = ?',
    [role, vc ? JSON.stringify(vc) : null, updatedAt, userId]
  );
}

export function insertSession(db: Database, token: string, userId: string, createdAt: string): void {
  execSql(
    db,
    'INSERT OR REPLACE INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)',
    [token, userId, createdAt]
  );
}

export function findDocumentByCid(db: Database, cid: string): DocumentRecord | null {
  const row = queryOne(
    db,
    'SELECT * FROM documents WHERE cid = ? ORDER BY uploaded_at DESC LIMIT 1',
    [cid]
  );
  return row ? mapDocumentRow(row) : null;
}

export function seedLoanProduct(db: Database, product: LoanProduct): void {
  execSql(
    db,
    `INSERT INTO loan_products (id, name, description, min_amount, max_amount, annual_interest_rate_bps, min_tenure_months, max_tenure_months, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       description = excluded.description,
       min_amount = excluded.min_amount,
       max_amount = excluded.max_amount,
       annual_interest_rate_bps = excluded.annual_interest_rate_bps`,
    [
      product.id,
      product.name,
      product.description,
      product.minAmount,
      product.maxAmount,
      product.annualInterestRateBps,
      product.minTenureMonths,
      product.maxTenureMonths,
      product.active ? 1 : 0,
    ]
  );
}
