import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import type {
  AuditEvent,
  DocumentRecord,
  LoanApplication,
  RiskAssessment,
  TransactionRecord,
} from '@mitraloan/shared';
import { execSql, getDb, queryAll, queryOne } from '../db/sqlite.js';
import {
  getNextAuditSequence,
  insertAuditEvent,
  insertTransaction,
  mapAuditRow,
  mapDocumentRow,
  mapLoanRow,
  mapProductRow,
  mapRiskRow,
  mapTransactionRow,
  mapUserRow,
} from '../db/repositories.js';
import { requireAuth, requireRole, type AuthenticatedRequest } from '../middleware/auth.js';
import { paymentProvider } from '../providers/localAdapters.js';
import { blockchainClient } from '../services/blockchainClient.js';
import {
  computeGenericEventHash,
  computeImmutableApplicationHash,
} from '../services/canonicalHash.js';
import { detectRealPii } from '../services/piiGuard.js';
import { ipfsClient } from '../services/ipfsClient.js';
import { scoreLoanApplication } from '../services/mlClient.js';

const router = Router();
const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'application/json',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_UPLOAD_MIME_TYPES.has(file.mimetype)) {
      cb(new Error('UNSUPPORTED_MIME_TYPE: Only application/pdf, text/plain, and application/json are allowed.'));
      return;
    }
    cb(null, true);
  },
});

const createLoanSchema = z.object({
  productId: z.string().min(1),
  purpose: z.string().min(3).max(240),
  features: z.object({
    monthlyIncome: z.number().nonnegative(),
    monthlyExpenses: z.number().nonnegative(),
    existingDebtObligations: z.number().nonnegative(),
    requestedAmount: z.number().positive(),
    tenureMonths: z.number().int().min(1).max(120),
    businessVintageMonths: z.number().nonnegative(),
    avgMonthlyDigitalTxnVolume: z.number().nonnegative(),
    pastOnTimeRepaymentRatio: z.number().min(0).max(1),
  }),
});

const decisionSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().max(240).optional(),
});

const repaySchema = z.object({
  amount: z.number().positive(),
});

const invalidActionSchema = z.object({
  action: z.enum(['DISBURSE_UNAPPROVED', 'OVER_REPAY', 'BORROWER_APPROVE']),
});

router.get('/', async (req, res) => {
  const db = await getDb();
  const borrowerId = typeof req.query.borrowerId === 'string' ? req.query.borrowerId : null;
  const status = typeof req.query.status === 'string' ? req.query.status : null;

  let sql = 'SELECT * FROM loans WHERE 1=1';
  const params: (string | number | null)[] = [];
  if (borrowerId) {
    sql += ' AND borrower_id = ?';
    params.push(borrowerId);
  }
  if (status) {
    sql += ' AND status = ?';
    params.push(status);
  }
  sql += ' ORDER BY created_at DESC';

  const rows = queryAll(db, sql, params);
  res.json({ loans: rows.map(mapLoanRow) });
});

router.post('/', requireAuth, requireRole('BORROWER', 'ADMIN'), async (req: AuthenticatedRequest, res) => {
  const parsed = createLoanSchema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({ error: 'INVALID_LOAN_PAYLOAD', message: parsed.error?.message ?? 'Invalid body' });
    return;
  }

  const db = await getDb();
  const productRow = queryOne(db, 'SELECT * FROM loan_products WHERE id = ?', [parsed.data.productId]);
  if (!productRow) {
    res.status(404).json({ error: 'PRODUCT_NOT_FOUND', message: 'Loan product not found' });
    return;
  }
  const product = mapProductRow(productRow);
  const { features, purpose } = parsed.data;

  const existingActive = queryOne<{ id: string; status: string }>(
    db,
    "SELECT id, status FROM loans WHERE borrower_id = ? AND status NOT IN ('REPAID', 'REJECTED', 'DEFAULTED') LIMIT 1",
    [req.user.id]
  );
  if (existingActive) {
    res.status(409).json({
      error: 'ACTIVE_LOAN_EXISTS',
      message:
        'You already have an active or pending loan. Complete repayment before applying for a new loan.',
      activeLoanId: existingActive.id,
    });
    return;
  }

  if (
    features.requestedAmount < product.minAmount ||
    features.requestedAmount > product.maxAmount ||
    features.tenureMonths < product.minTenureMonths ||
    features.tenureMonths > product.maxTenureMonths
  ) {
    res.status(400).json({
      error: 'LOAN_OUT_OF_BOUNDS',
      message: `Requested amount must be ${product.minAmount}-${product.maxAmount} and tenure ${product.minTenureMonths}-${product.maxTenureMonths} months for ${product.name}.`,
    });
    return;
  }

  const now = new Date().toISOString();
  const loanId = `loan_${crypto.randomUUID().slice(0, 8)}`;

  const baseLoan = {
    id: loanId,
    borrowerId: req.user.id,
    borrowerDid: req.user.did,
    borrowerEvmAddress: req.user.evmAddress,
    productId: product.id,
    purpose,
    ...features,
    createdAt: now,
  };
  const applicationHash = computeImmutableApplicationHash(baseLoan);

  const mlResult = await scoreLoanApplication(features);
  const chainSubmit = await blockchainClient.submitApplication(
    req.user.hardhatAccountIndex,
    applicationHash,
    features.requestedAmount,
    features.tenureMonths
  );

  const interestAmount = Math.round(
    features.requestedAmount *
      (product.annualInterestRateBps / 10000) *
      (features.tenureMonths / 12)
  );
  const totalDue = features.requestedAmount + interestAmount;

  const loan: LoanApplication = {
    ...baseLoan,
    onChainLoanId: chainSubmit?.onChainLoanId ?? null,
    lenderId: null,
    status: 'SCORED',
    disbursedAmount: 0,
    interestAmount,
    totalDue,
    totalRepaid: 0,
    applicationHash,
    updatedAt: now,
  };

  execSql(
    db,
    `INSERT INTO loans (
      id, on_chain_loan_id, borrower_id, borrower_did, borrower_evm_address, lender_id,
      product_id, purpose, monthly_income, monthly_expenses, existing_debt_obligations,
      requested_amount, tenure_months, business_vintage_months, avg_monthly_digital_txn_volume,
      past_on_time_repayment_ratio, status, disbursed_amount, interest_amount, total_due,
      total_repaid, application_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      loan.id,
      loan.onChainLoanId,
      loan.borrowerId,
      loan.borrowerDid,
      loan.borrowerEvmAddress,
      loan.lenderId,
      loan.productId,
      loan.purpose,
      loan.monthlyIncome,
      loan.monthlyExpenses,
      loan.existingDebtObligations,
      loan.requestedAmount,
      loan.tenureMonths,
      loan.businessVintageMonths,
      loan.avgMonthlyDigitalTxnVolume,
      loan.pastOnTimeRepaymentRatio,
      loan.status,
      loan.disbursedAmount,
      loan.interestAmount,
      loan.totalDue,
      loan.totalRepaid,
      loan.applicationHash,
      loan.createdAt,
      loan.updatedAt,
    ]
  );

  const assessmentSummary = JSON.stringify({
    loanId,
    pdScore: mlResult.pdScore,
    creditScore: mlResult.creditScore,
    riskTier: mlResult.riskTier,
    anomalyFlag: mlResult.anomalyFlag,
  });
  const assessmentHash = computeGenericEventHash({
    loanId,
    pdScore: mlResult.pdScore,
    creditScore: mlResult.creditScore,
    riskTier: mlResult.riskTier,
  });

  const riskAssessment: RiskAssessment = {
    id: `risk_${crypto.randomUUID().slice(0, 8)}`,
    loanId,
    modelVersion: '1.0.0',
    pdScore: mlResult.pdScore,
    creditScore: mlResult.creditScore,
    riskTier: mlResult.riskTier,
    anomalyFlag: mlResult.anomalyFlag,
    topDrivers: mlResult.topDrivers,
    explanationSummary: mlResult.explanationSummary,
    assessmentHash,
    assessedAt: now,
  };

  execSql(
    db,
    `INSERT INTO risk_assessments (id, loan_id, model_version, pd_score, credit_score, risk_tier, anomaly_flag, top_drivers_json, explanation_summary, assessment_hash, assessed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      riskAssessment.id,
      riskAssessment.loanId,
      riskAssessment.modelVersion,
      riskAssessment.pdScore,
      riskAssessment.creditScore,
      riskAssessment.riskTier,
      riskAssessment.anomalyFlag ? 1 : 0,
      JSON.stringify(riskAssessment.topDrivers),
      riskAssessment.explanationSummary,
      riskAssessment.assessmentHash,
      riskAssessment.assessedAt,
    ]
  );

  const ev1: AuditEvent = {
    id: `aud_${crypto.randomUUID().slice(0, 8)}`,
    loanId,
    sequence: 1,
    eventType: 'APPLICATION_SUBMITTED',
    offChainHash: applicationHash,
    onChainHash: chainSubmit ? applicationHash : null,
    txHash: chainSubmit?.txHash ?? null,
    blockNumber: chainSubmit?.blockNumber ?? null,
    actorDid: req.user.did,
    payloadSummary: 'Immutable application payload',
    timestamp: now,
  };
  insertAuditEvent(db, ev1);

  const riskAnchor =
    loan.onChainLoanId !== null
      ? await blockchainClient.anchorEventHash(
          req.user.hardhatAccountIndex,
          loan.onChainLoanId,
          'RISK_ASSESSED',
          assessmentHash
        )
      : null;

  const ev2: AuditEvent = {
    id: `aud_${crypto.randomUUID().slice(0, 8)}`,
    loanId,
    sequence: 2,
    eventType: 'RISK_ASSESSED',
    offChainHash: assessmentHash,
    onChainHash: riskAnchor ? assessmentHash : null,
    txHash: riskAnchor?.txHash ?? null,
    blockNumber: riskAnchor?.blockNumber ?? null,
    actorDid: 'did:mitraloan:ml:fair-credit-v1',
    payloadSummary: assessmentSummary,
    timestamp: now,
  };
  insertAuditEvent(db, ev2);

  insertTransaction(db, {
    id: `tx_${crypto.randomUUID().slice(0, 8)}`,
    loanId,
    actorId: req.user.id,
    actorAddress: req.user.evmAddress,
    txType: 'APPLICATION_SUBMIT',
    status: chainSubmit ? 'CONFIRMED' : 'PENDING',
    txHash: chainSubmit?.txHash ?? null,
    blockNumber: chainSubmit?.blockNumber ?? null,
    amount: loan.requestedAmount,
    errorName: null,
    errorReason: null,
    createdAt: now,
  });

  res.status(201).json({ loan, riskAssessment, auditEvents: [ev1, ev2] });
});

router.get('/:id', async (req, res) => {
  const db = await getDb();
  const loanId = String(req.params.id);
  const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loanId]);
  if (!loanRow) {
    res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
    return;
  }

  const riskRow = queryOne(db, 'SELECT * FROM risk_assessments WHERE loan_id = ?', [req.params.id]);
  const docRows = queryAll(db, 'SELECT * FROM documents WHERE loan_id = ? ORDER BY uploaded_at ASC', [req.params.id]);
  const txRows = queryAll(db, 'SELECT * FROM transactions WHERE loan_id = ? ORDER BY created_at DESC', [req.params.id]);
  const auditRows = queryAll(db, 'SELECT * FROM audit_events WHERE loan_id = ? ORDER BY sequence ASC', [req.params.id]);

  res.json({
    loan: mapLoanRow(loanRow),
    riskAssessment: riskRow ? mapRiskRow(riskRow) : null,
    documents: docRows.map(mapDocumentRow),
    transactions: txRows.map(mapTransactionRow),
    auditEvents: auditRows.map(mapAuditRow),
  });
});

router.post(
  '/:id/documents',
  requireAuth,
  upload.single('file'),
  async (req: AuthenticatedRequest, res) => {
    if (!req.file || !req.user) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Multipart file field "file" is required' });
      return;
    }
    if (detectRealPii(req.file.originalname)) {
      res.status(400).json({
        error: 'REAL_PII_BLOCKED',
        message: 'Real Indian PAN or Aadhaar detected in uploaded filename.',
      });
      return;
    }

    const db = await getDb();
    const loanId = String(req.params.id);
    const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loanId]);
    if (!loanRow) {
      res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
      return;
    }
    const loan = mapLoanRow(loanRow);

    const putRes = await ipfsClient.uploadBytes(req.file.buffer, req.file.originalname);
    const now = new Date().toISOString();
    const doc: DocumentRecord = {
      id: `doc_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      uploaderId: req.user.id,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype || 'application/octet-stream',
      sizeBytes: putRes.sizeBytes,
      sha256: putRes.sha256,
      cid: putRes.cid,
      storageBackend: putRes.storageBackend,
      uploadedAt: now,
    };

    execSql(
      db,
      `INSERT INTO documents (id, loan_id, uploader_id, file_name, mime_type, size_bytes, sha256, cid, storage_backend, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        doc.id,
        doc.loanId,
        doc.uploaderId,
        doc.fileName,
        doc.mimeType,
        doc.sizeBytes,
        doc.sha256,
        doc.cid,
        doc.storageBackend,
        doc.uploadedAt,
      ]
    );

    const summaryObj = { loanId: loan.id, docId: doc.id, cid: doc.cid, sha256: doc.sha256 };
    const docHash = computeGenericEventHash(summaryObj);
    const anchor =
      loan.onChainLoanId !== null
        ? await blockchainClient.anchorEventHash(
            req.user.hardhatAccountIndex,
            loan.onChainLoanId,
            'DOCUMENT_ANCHORED',
            docHash
          )
        : null;

    const auditEvent: AuditEvent = {
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      sequence: getNextAuditSequence(db, loan.id),
      eventType: 'DOCUMENT_ANCHORED',
      offChainHash: docHash,
      onChainHash: anchor ? docHash : null,
      txHash: anchor?.txHash ?? null,
      blockNumber: anchor?.blockNumber ?? null,
      actorDid: req.user.did,
      payloadSummary: JSON.stringify(summaryObj),
      timestamp: now,
    };
    insertAuditEvent(db, auditEvent);

    res.status(201).json({ document: doc, auditEvent });
  }
);

router.get('/:id/documents/:docId/download', async (req, res) => {
  const db = await getDb();
  const docRow = queryOne(
    db,
    'SELECT * FROM documents WHERE id = ? AND loan_id = ?',
    [req.params.docId, req.params.id]
  );
  if (!docRow) {
    res.status(404).json({ error: 'DOCUMENT_NOT_FOUND', message: 'Document not found' });
    return;
  }
  const doc = mapDocumentRow(docRow);

  try {
    const bytes = await ipfsClient.downloadVerified(doc.cid, doc.sha256);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${doc.fileName}"`);
    res.setHeader('X-Content-SHA256', doc.sha256);
    res.setHeader('X-IPFS-CID', doc.cid);
    res.send(bytes);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('BYTE_INTEGRITY_MISMATCH')) {
      res.status(409).json({ error: 'BYTE_INTEGRITY_MISMATCH', message: msg });
      return;
    }
    res.status(404).json({ error: 'IPFS_BLOCK_NOT_FOUND', message: msg });
  }
});

router.post(
  '/:id/decision',
  requireAuth,
  requireRole('LENDER', 'ADMIN'),
  async (req: AuthenticatedRequest, res) => {
    const parsed = decisionSchema.safeParse(req.body);
    if (!parsed.success || !req.user) {
      res.status(400).json({ error: 'INVALID_DECISION', message: parsed.error?.message ?? 'Invalid decision' });
      return;
    }

    const db = await getDb();
    const loanId = String(req.params.id);
    const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loanId]);
    if (!loanRow) {
      res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
      return;
    }
    const loan = mapLoanRow(loanRow);
    if (loan.status !== 'SUBMITTED' && loan.status !== 'SCORED') {
      const reason = `Cannot decide loan in state ${loan.status}`;
      insertTransaction(db, {
        id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        loanId: loan.id,
        actorId: req.user.id,
        actorAddress: req.user.evmAddress,
        txType: parsed.data.decision === 'APPROVE' ? 'LOAN_APPROVE' : 'LOAN_REJECT',
        status: 'FAILED',
        txHash: null,
        blockNumber: null,
        amount: loan.totalDue,
        errorName: 'InvalidLoanState',
        errorReason: reason,
        createdAt: new Date().toISOString(),
      });
      res.status(409).json({ error: 'INVALID_LOAN_STATE', message: reason });
      return;
    }

    const newStatus = parsed.data.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const now = new Date().toISOString();
    const payload = { loanId: loan.id, decision: parsed.data.decision, lenderDid: req.user.did };
    const evHash = computeGenericEventHash(payload);

    const receipt =
      loan.onChainLoanId !== null
        ? parsed.data.decision === 'APPROVE'
          ? await blockchainClient.approveLoan(
              req.user.hardhatAccountIndex,
              loan.onChainLoanId,
              loan.interestAmount,
              evHash
            )
          : await blockchainClient.rejectLoan(
              req.user.hardhatAccountIndex,
              loan.onChainLoanId,
              evHash
            )
        : null;

    execSql(
      db,
      'UPDATE loans SET status = ?, lender_id = ?, updated_at = ? WHERE id = ?',
      [newStatus, req.user.id, now, loan.id]
    );
    const updatedLoan = mapLoanRow(queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loan.id])!);

    const tx: TransactionRecord = {
      id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      actorId: req.user.id,
      actorAddress: req.user.evmAddress,
      txType: parsed.data.decision === 'APPROVE' ? 'LOAN_APPROVE' : 'LOAN_REJECT',
      status: receipt ? 'CONFIRMED' : 'PENDING',
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      amount: loan.totalDue,
      errorName: null,
      errorReason: null,
      createdAt: now,
    };
    insertTransaction(db, tx);

    const auditEvent: AuditEvent = {
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      sequence: getNextAuditSequence(db, loan.id),
      eventType: 'LENDER_DECISION',
      offChainHash: evHash,
      onChainHash: receipt ? evHash : null,
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      actorDid: req.user.did,
      payloadSummary: JSON.stringify(payload),
      timestamp: now,
    };
    insertAuditEvent(db, auditEvent);

    res.json({ loan: updatedLoan, transaction: tx, auditEvent });
  }
);

router.post(
  '/:id/disburse',
  requireAuth,
  requireRole('LENDER', 'ADMIN'),
  async (req: AuthenticatedRequest, res) => {
    if (!req.user) return;
    const db = await getDb();
    const loanId = String(req.params.id);
    const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loanId]);
    if (!loanRow) {
      res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
      return;
    }
    const loan = mapLoanRow(loanRow);
    if (loan.status !== 'APPROVED') {
      const reason = `Loan must be APPROVED before disbursement (current: ${loan.status})`;
      insertTransaction(db, {
        id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        loanId: loan.id,
        actorId: req.user.id,
        actorAddress: req.user.evmAddress,
        txType: 'LOAN_DISBURSE',
        status: 'FAILED',
        txHash: null,
        blockNumber: null,
        amount: loan.requestedAmount,
        errorName: 'InvalidLoanState',
        errorReason: reason,
        createdAt: new Date().toISOString(),
      });
      res.status(409).json({ error: 'INVALID_LOAN_STATE', message: reason });
      return;
    }

    const now = new Date().toISOString();
    const receipt =
      loan.onChainLoanId !== null
        ? await blockchainClient.disburseLoan(req.user.hardhatAccountIndex, loan.onChainLoanId)
        : null;
    await paymentProvider.disburse(loan.id, loan.borrowerEvmAddress, loan.requestedAmount);

    execSql(
      db,
      'UPDATE loans SET status = ?, disbursed_amount = ?, updated_at = ? WHERE id = ?',
      ['DISBURSED', loan.requestedAmount, now, loan.id]
    );
    const updatedLoan = mapLoanRow(queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loan.id])!);

    const tx: TransactionRecord = {
      id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      actorId: req.user.id,
      actorAddress: req.user.evmAddress,
      txType: 'LOAN_DISBURSE',
      status: receipt ? 'CONFIRMED' : 'PENDING',
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      amount: loan.requestedAmount,
      errorName: null,
      errorReason: null,
      createdAt: now,
    };
    insertTransaction(db, tx);

    const payload = { loanId: loan.id, disbursedAmount: loan.requestedAmount };
    const evHash = computeGenericEventHash(payload);
    const auditEvent: AuditEvent = {
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      sequence: getNextAuditSequence(db, loan.id),
      eventType: 'LOAN_DISBURSED',
      offChainHash: evHash,
      onChainHash: receipt ? (receipt.payloadHash ?? evHash) : null,
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      actorDid: req.user.did,
      payloadSummary: JSON.stringify(payload),
      timestamp: now,
    };
    insertAuditEvent(db, auditEvent);

    res.json({ loan: updatedLoan, transaction: tx, auditEvent });
  }
);

router.post(
  '/:id/repay',
  requireAuth,
  requireRole('BORROWER', 'ADMIN'),
  async (req: AuthenticatedRequest, res) => {
    const parsed = repaySchema.safeParse(req.body);
    if (!parsed.success || !req.user) {
      res.status(400).json({ error: 'INVALID_REPAYMENT', message: parsed.error?.message ?? 'Invalid amount' });
      return;
    }

    const db = await getDb();
    const loanId = String(req.params.id);
    const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loanId]);
    if (!loanRow) {
      res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
      return;
    }
    const loan = mapLoanRow(loanRow);
    if (req.user.role === 'BORROWER' && loan.borrowerId !== req.user.id) {
      res.status(403).json({
        error: 'FORBIDDEN',
        message: 'Borrowers can only repay their own loans',
      });
      return;
    }
    if (loan.status !== 'DISBURSED' && loan.status !== 'REPAYING') {
      const reason = `Cannot repay loan in state ${loan.status}`;
      insertTransaction(db, {
        id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        loanId: loan.id,
        actorId: req.user.id,
        actorAddress: req.user.evmAddress,
        txType: 'LOAN_REPAY',
        status: 'FAILED',
        txHash: null,
        blockNumber: null,
        amount: parsed.data.amount,
        errorName: 'InvalidLoanState',
        errorReason: reason,
        createdAt: new Date().toISOString(),
      });
      res.status(409).json({ error: 'INVALID_LOAN_STATE', message: reason });
      return;
    }

    const remainingDue = loan.totalDue - loan.totalRepaid;
    if (parsed.data.amount > remainingDue) {
      const reason = `Repayment ${parsed.data.amount} exceeds remaining due ${remainingDue}`;
      insertTransaction(db, {
        id: `tx_${crypto.randomUUID().slice(0, 8)}`,
        loanId: loan.id,
        actorId: req.user.id,
        actorAddress: req.user.evmAddress,
        txType: 'LOAN_REPAY',
        status: 'FAILED',
        txHash: null,
        blockNumber: null,
        amount: parsed.data.amount,
        errorName: 'OverRepayment',
        errorReason: reason,
        createdAt: new Date().toISOString(),
      });
      res.status(409).json({
        error: 'OVER_REPAYMENT',
        message: reason,
      });
      return;
    }

    const now = new Date().toISOString();
    const newTotalRepaid = loan.totalRepaid + parsed.data.amount;
    const newStatus = newTotalRepaid >= loan.totalDue ? 'REPAID' : 'REPAYING';
    const payload = { loanId: loan.id, amount: parsed.data.amount, totalRepaid: newTotalRepaid };
    const evHash = computeGenericEventHash(payload);

    const receipt =
      loan.onChainLoanId !== null
        ? await blockchainClient.repayLoan(
            req.user.hardhatAccountIndex,
            loan.onChainLoanId,
            parsed.data.amount,
            evHash
          )
        : null;
    await paymentProvider.collectRepayment(loan.id, req.user.evmAddress, parsed.data.amount);

    execSql(
      db,
      'UPDATE loans SET total_repaid = ?, status = ?, updated_at = ? WHERE id = ?',
      [newTotalRepaid, newStatus, now, loan.id]
    );
    const updatedLoan = mapLoanRow(queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loan.id])!);

    const tx: TransactionRecord = {
      id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      actorId: req.user.id,
      actorAddress: req.user.evmAddress,
      txType: 'LOAN_REPAY',
      status: receipt ? 'CONFIRMED' : 'PENDING',
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      amount: parsed.data.amount,
      errorName: null,
      errorReason: null,
      createdAt: now,
    };
    insertTransaction(db, tx);

    const auditEvent: AuditEvent = {
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      loanId: loan.id,
      sequence: getNextAuditSequence(db, loan.id),
      eventType: newStatus === 'REPAID' ? 'LOAN_REPAID' : 'REPAYMENT_RECORDED',
      offChainHash: evHash,
      onChainHash: receipt ? evHash : null,
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      actorDid: req.user.did,
      payloadSummary: JSON.stringify(payload),
      timestamp: now,
    };
    insertAuditEvent(db, auditEvent);

    res.json({ loan: updatedLoan, transaction: tx, auditEvent });
  }
);

router.post('/:id/simulate-invalid-action', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = invalidActionSchema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({ error: 'INVALID_ACTION', message: 'action must be DISBURSE_UNAPPROVED | OVER_REPAY | BORROWER_APPROVE' });
    return;
  }

  const db = await getDb();
  const loanId = String(req.params.id);
  const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [loanId]);
  if (!loanRow) {
    res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
    return;
  }
  const loan = mapLoanRow(loanRow);
  if (loan.onChainLoanId === null) {
    res.status(409).json({
      error: 'MISSING_ONCHAIN_LOAN',
      message: 'Loan has no onChainLoanId. Ensure Hardhat is running and contract is deployed.',
    });
    return;
  }

  const borrowerRow = queryOne(db, 'SELECT * FROM users WHERE id = ?', [loan.borrowerId]);
  const borrower = borrowerRow ? mapUserRow(borrowerRow) : req.user;
  const lenderRow = queryOne(db, "SELECT * FROM users WHERE role = 'LENDER' LIMIT 1");
  const lender = lenderRow ? mapUserRow(lenderRow) : req.user;

  const revertResult = await blockchainClient.simulateInvalidAction({
    action: parsed.data.action,
    onChainLoanId: loan.onChainLoanId,
    borrowerAccountIndex: borrower.hardhatAccountIndex,
    lenderAccountIndex: lender.hardhatAccountIndex,
    totalDue: loan.totalDue,
  });

  const txId = `tx_${crypto.randomUUID().slice(0, 8)}`;
  insertTransaction(db, {
    id: txId,
    loanId: loan.id,
    actorId: req.user.id,
    actorAddress: req.user.evmAddress,
    txType: 'INVALID_ACTION_REVERT',
    status: 'FAILED',
    txHash: revertResult.txHash,
    blockNumber: null,
    amount: null,
    errorName: revertResult.errorName,
    errorReason: revertResult.reason,
    createdAt: new Date().toISOString(),
  });

  res.status(409).json({
    reverted: true,
    errorName: revertResult.errorName,
    reason: revertResult.reason,
    txRecordId: txId,
  });
});

export default router;
