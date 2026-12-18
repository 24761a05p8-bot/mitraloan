import { Router } from 'express';
import type {
  AuditEventVerification,
  VerificationReport,
  VerificationStatus,
} from '@mitraloan/shared';
import { execSql, getDb, queryAll, queryOne } from '../db/sqlite.js';
import { mapAuditRow, mapLoanRow, mapRiskRow, mapTransactionRow } from '../db/repositories.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { blockchainClient } from '../services/blockchainClient.js';
import { recomputeAuditEventHash } from '../services/canonicalHash.js';

const router = Router();

router.get('/logs', requireAuth, requireRole('AUDITOR', 'ADMIN'), async (_req, res) => {
  const db = await getDb();
  const auditEvents = queryAll(db, 'SELECT * FROM audit_events ORDER BY timestamp DESC').map(mapAuditRow);
  const transactions = queryAll(db, 'SELECT * FROM transactions ORDER BY created_at DESC').map(mapTransactionRow);
  res.json({ auditEvents, transactions });
});

router.get('/loans/:id/verify', async (req, res) => {
  const db = await getDb();
  const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [req.params.id]);
  if (!loanRow) {
    res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
    return;
  }
  const loan = mapLoanRow(loanRow);
  const riskRow = queryOne(db, 'SELECT * FROM risk_assessments WHERE loan_id = ?', [loan.id]);
  const riskAssessment = riskRow ? mapRiskRow(riskRow) : null;
  const events = queryAll(
    db,
    'SELECT * FROM audit_events WHERE loan_id = ? ORDER BY sequence ASC',
    [loan.id]
  ).map(mapAuditRow);

  const liveAnchors =
    loan.onChainLoanId !== null
      ? await blockchainClient.getOnChainAuditAnchors(loan.onChainLoanId)
      : null;

  let tamperedEvents = 0;
  let missingAnchors = 0;
  const eventTypeCounts = new Map<string, number>();

  const eventResults: AuditEventVerification[] = events.map((ev) => {
    const recomputedHash = recomputeAuditEventHash(
      ev.eventType,
      loan,
      ev.payloadSummary,
      riskAssessment
    );

    const occIndex = eventTypeCounts.get(ev.eventType) ?? 0;
    eventTypeCounts.set(ev.eventType, occIndex + 1);
    const matchingLiveByType = liveAnchors?.filter((a) => a.eventType === ev.eventType) ?? [];
    const liveAnchor =
      matchingLiveByType[occIndex] ?? liveAnchors?.find((a) => a.eventIndex === ev.sequence - 1);
    const effectiveOnChainHash = liveAnchor?.payloadHash ?? ev.onChainHash;

    const offChainMatchesRecomputed = recomputedHash === ev.offChainHash;
    const expectedOnChainHash =
      ev.eventType === 'LOAN_DISBURSED' ? (ev.onChainHash ?? recomputedHash) : recomputedHash;
    const onChainMatchesExpected =
      effectiveOnChainHash !== null && effectiveOnChainHash === expectedOnChainHash;

    if (!offChainMatchesRecomputed) {
      tamperedEvents += 1;
      return {
        sequence: ev.sequence,
        eventType: ev.eventType,
        offChainHash: ev.offChainHash,
        recomputedHash,
        onChainHash: effectiveOnChainHash,
        matched: false,
        mismatchReason:
          'Off-chain record modified; recomputed canonical keccak256 hash no longer matches anchored hash.',
      };
    }

    if (effectiveOnChainHash === null) {
      missingAnchors += 1;
      return {
        sequence: ev.sequence,
        eventType: ev.eventType,
        offChainHash: ev.offChainHash,
        recomputedHash,
        onChainHash: null,
        matched: true,
        mismatchReason:
          'On-chain anchor missing (Hardhat node offline when event recorded).',
      };
    }

    if (!onChainMatchesExpected) {
      tamperedEvents += 1;
      return {
        sequence: ev.sequence,
        eventType: ev.eventType,
        offChainHash: ev.offChainHash,
        recomputedHash,
        onChainHash: effectiveOnChainHash,
        matched: false,
        mismatchReason: 'Recomputed canonical keccak256 hash mismatches on-chain anchor.',
      };
    }

    return {
      sequence: ev.sequence,
      eventType: ev.eventType,
      offChainHash: ev.offChainHash,
      recomputedHash,
      onChainHash: effectiveOnChainHash,
      matched: true,
    };
  });

  let status: VerificationStatus = 'VERIFIED';
  if (tamperedEvents > 0) {
    status = 'TAMPER_DETECTED';
  } else if (missingAnchors > 0) {
    status = 'MISSING_ONCHAIN_ANCHOR';
  }

  const report: VerificationReport = {
    loanId: loan.id,
    status,
    verifiedAt: new Date().toISOString(),
    totalEvents: events.length,
    verifiedEvents: events.length - tamperedEvents,
    tamperedEvents,
    events: eventResults,
    summary:
      status === 'VERIFIED'
        ? `All ${events.length} audit events verified against canonical & on-chain hashes.`
        : status === 'TAMPER_DETECTED'
          ? `Tampering detected on ${tamperedEvents} of ${events.length} audit events.`
          : `Off-chain hashes valid, but ${missingAnchors} event(s) lack an on-chain anchor.`,
  };

  res.json(report);
});

router.post('/loans/:id/simulate-tamper', async (req, res) => {
  const db = await getDb();
  const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [req.params.id]);
  if (!loanRow) {
    res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
    return;
  }
  const loan = mapLoanRow(loanRow);

  // Snapshot original immutable fields once so restore-tamper is idempotent
  const existingBackup = queryOne(db, 'SELECT loan_id FROM tamper_backups WHERE loan_id = ?', [loan.id]);
  if (!existingBackup) {
    execSql(
      db,
      'INSERT INTO tamper_backups (loan_id, original_purpose, original_requested_amount, tampered_at) VALUES (?, ?, ?, ?)',
      [loan.id, loan.purpose, loan.requestedAmount, new Date().toISOString()]
    );
  }

  const body = (req.body ?? {}) as { field?: string; delta?: number };
  const delta = typeof body.delta === 'number' && Number.isFinite(body.delta) ? body.delta : 250000;
  const newPurpose = body.field === 'requestedAmount' ? loan.purpose : `[TAMPERED] ${loan.purpose}`;
  const newAmount = body.field === 'purpose' ? loan.requestedAmount : loan.requestedAmount + delta;

  execSql(
    db,
    'UPDATE loans SET purpose = ?, requested_amount = ? WHERE id = ?',
    [newPurpose, newAmount, loan.id]
  );

  res.json({
    tampered: true,
    loanId: loan.id,
    fieldMutated: body.field ?? 'purpose, requestedAmount',
  });
});

router.post('/loans/:id/restore-tamper', async (req, res) => {
  const db = await getDb();
  const backup = queryOne<{ original_purpose: string; original_requested_amount: number }>(
    db,
    'SELECT original_purpose, original_requested_amount FROM tamper_backups WHERE loan_id = ?',
    [req.params.id]
  );
  if (!backup) {
    res.status(404).json({ error: 'NO_TAMPER_BACKUP', message: 'No tamper backup snapshot found for this loan' });
    return;
  }

  execSql(
    db,
    'UPDATE loans SET purpose = ?, requested_amount = ? WHERE id = ?',
    [backup.original_purpose, Number(backup.original_requested_amount), req.params.id]
  );
  execSql(db, 'DELETE FROM tamper_backups WHERE loan_id = ?', [req.params.id]);

  res.json({ restored: true, loanId: req.params.id });
});

export default router;

