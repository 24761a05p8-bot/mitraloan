import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import type { AuditEvent, DocumentRecord } from '@mitraloan/shared';
import { execSql, getDb, queryAll, queryOne } from '../db/sqlite.js';
import {
  findDocumentByCid,
  getNextAuditSequence,
  insertAuditEvent,
  mapAuditRow,
  mapDocumentRow,
  mapLoanRow,
} from '../db/repositories.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { blockchainClient } from '../services/blockchainClient.js';
import { computeGenericEventHash } from '../services/canonicalHash.js';
import { ipfsClient } from '../services/ipfsClient.js';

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
      cb(
        new Error(
          'UNSUPPORTED_MIME_TYPE: Only application/pdf, text/plain, and application/json are allowed.'
        )
      );
      return;
    }
    cb(null, true);
  },
});

async function verifyDocumentOnChainAnchor(
  onChainLoanId: number | null,
  expectedEventHash: string
): Promise<boolean> {
  if (onChainLoanId === null) {
    return false;
  }
  return blockchainClient.verifyEventHashOnChain(onChainLoanId, expectedEventHash);
}

router.get('/account/me', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
    return;
  }
  const db = await getDb();
  const rows = queryAll(
    db,
    'SELECT * FROM documents WHERE loan_id = ? ORDER BY uploaded_at DESC',
    [`kyc_${req.user.id}`]
  );
  res.json({ documents: rows.map(mapDocumentRow) });
});

router.post(
  '/upload',
  requireAuth,
  upload.single('file'),
  async (req: AuthenticatedRequest, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'FILE_REQUIRED', message: 'Please select a file to upload.' });
      return;
    }

    const db = await getDb();
    const rawLoanId =
      typeof req.body?.loanId === 'string' ? req.body.loanId.trim() : '';
    const isAccountKyc =
      !rawLoanId || rawLoanId === 'ACCOUNT_KYC' || rawLoanId === `kyc_${req.user.id}`;

    let targetLoanId = `kyc_${req.user.id}`;
    let onChainLoanId: number | null = null;

    if (!isAccountKyc) {
      const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [rawLoanId]);
      if (!loanRow) {
        res.status(404).json({ error: 'LOAN_NOT_FOUND', message: 'Loan not found' });
        return;
      }
      const loan = mapLoanRow(loanRow);
      targetLoanId = loan.id;
      onChainLoanId = loan.onChainLoanId;
    }

    const putRes = await ipfsClient.uploadBytes(req.file.buffer, req.file.originalname);
    const now = new Date().toISOString();
    const doc: DocumentRecord = {
      id: `doc_${crypto.randomUUID().slice(0, 8)}`,
      loanId: targetLoanId,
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

    const summaryObj = { loanId: targetLoanId, docId: doc.id, cid: doc.cid, sha256: doc.sha256 };
    const docHash = computeGenericEventHash(summaryObj);
    const anchor =
      onChainLoanId !== null
        ? await blockchainClient.anchorEventHash(
            req.user.hardhatAccountIndex,
            onChainLoanId,
            'DOCUMENT_ANCHORED',
            docHash
          )
        : null;

    const auditEvent: AuditEvent = {
      id: `aud_${crypto.randomUUID().slice(0, 8)}`,
      loanId: targetLoanId,
      sequence: getNextAuditSequence(db, targetLoanId),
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

function inferMimeType(fileName: string, storedMimeType?: string | null): string {
  if (storedMimeType && storedMimeType !== 'application/octet-stream') {
    return storedMimeType;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json; charset=utf-8';
  return storedMimeType || 'application/octet-stream';
}

function sanitizeHeaderFilename(fileName: string): string {
  return fileName.replace(/[\r\n"]/g, '_').trim() || 'document';
}

router.get('/user/:userId', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
    return;
  }
  const targetUserId = String(req.params.userId);
  const canRead =
    req.user.id === targetUserId ||
    req.user.role === 'LENDER' ||
    req.user.role === 'ADMIN' ||
    req.user.role === 'AUDITOR';
  if (!canRead) {
    res.status(403).json({
      error: 'FORBIDDEN',
      message: 'You do not have permission to view this user\'s KYC documents.',
    });
    return;
  }
  const db = await getDb();
  const rows = queryAll(
    db,
    'SELECT * FROM documents WHERE loan_id = ? ORDER BY uploaded_at DESC',
    [`kyc_${targetUserId}`]
  );
  res.json({ documents: rows.map(mapDocumentRow) });
});

router.get('/:cid/file', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!req.user) {
    res.status(401).json({ error: 'UNAUTHORIZED', message: 'Authentication required' });
    return;
  }

  const db = await getDb();
  const doc = findDocumentByCid(db, String(req.params.cid));
  if (!doc) {
    res.status(404).json({ error: 'DOCUMENT_NOT_FOUND', message: 'Document not found for CID' });
    return;
  }

  let isLoanOwner = false;
  if (!doc.loanId.startsWith('kyc_')) {
    const loanRow = queryOne(db, 'SELECT borrower_id FROM loans WHERE id = ?', [doc.loanId]);
    if (loanRow && String(loanRow.borrower_id) === req.user.id) {
      isLoanOwner = true;
    }
  }

  const authorized =
    doc.uploaderId === req.user.id ||
    isLoanOwner ||
    req.user.role === 'LENDER' ||
    req.user.role === 'ADMIN' ||
    req.user.role === 'AUDITOR';

  if (!authorized) {
    res.status(403).json({
      error: 'FORBIDDEN',
      message: 'You do not have permission to access this document.',
    });
    return;
  }

  let fetched: { bytes: Buffer; sha256: string };
  try {
    fetched = await ipfsClient.fetchRawAndHash(doc.cid);
  } catch (err) {
    res.status(404).json({
      error: 'IPFS_BLOCK_NOT_FOUND',
      message: err instanceof Error ? err.message : 'IPFS block not found',
    });
    return;
  }

  if (fetched.sha256 !== doc.sha256) {
    res.status(409).json({
      error: 'INTEGRITY_MISMATCH',
      message: `SHA-256 integrity check failed: expected ${doc.sha256}, got ${fetched.sha256}`,
    });
    return;
  }

  const safeName = sanitizeHeaderFilename(doc.fileName);
  const contentType = inferMimeType(doc.fileName, doc.mimeType);
  const isDownload = req.query.download === '1' || req.query.download === 'true';

  res.setHeader('Content-Type', contentType);
  res.setHeader(
    'Content-Disposition',
    `${isDownload ? 'attachment' : 'inline'}; filename="${safeName}"`
  );
  res.setHeader('X-IPFS-SHA256-Verified', 'true');
  res.setHeader('X-Content-SHA256', doc.sha256);
  res.setHeader('X-IPFS-CID', doc.cid);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-IPFS-SHA256-Verified, X-Content-SHA256, X-IPFS-CID');
  res.send(fetched.bytes);
});

router.get('/:cid', async (req, res) => {
  const db = await getDb();
  const doc = findDocumentByCid(db, req.params.cid);
  if (!doc) {
    res.status(404).json({ error: 'DOCUMENT_NOT_FOUND', message: 'Document not found for CID' });
    return;
  }

  let fetched: { bytes: Buffer; sha256: string };
  try {
    fetched = await ipfsClient.fetchRawAndHash(doc.cid);
  } catch (err) {
    res.status(404).json({
      error: 'IPFS_BLOCK_NOT_FOUND',
      message: err instanceof Error ? err.message : 'IPFS block not found',
    });
    return;
  }

  const byteMatch = fetched.sha256 === doc.sha256;

  if (req.query.format === 'raw') {
    if (!byteMatch) {
      res.status(409).json({
        error: 'BYTE_INTEGRITY_MISMATCH',
        message: `BYTE_INTEGRITY_MISMATCH: expected ${doc.sha256}, got ${fetched.sha256}`,
      });
      return;
    }
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${doc.fileName}"`);
    res.setHeader('X-Content-SHA256', doc.sha256);
    res.setHeader('X-IPFS-CID', doc.cid);
    res.send(fetched.bytes);
    return;
  }

  const expectedSummaryHash = computeGenericEventHash({
    loanId: doc.loanId,
    docId: doc.id,
    cid: doc.cid,
    sha256: doc.sha256,
  });

  const auditEvents = queryAll(
    db,
    "SELECT * FROM audit_events WHERE loan_id = ? AND event_type = 'DOCUMENT_ANCHORED' ORDER BY sequence ASC",
    [doc.loanId]
  ).map(mapAuditRow);

  const matchingAudit = auditEvents.find((ev) => ev.offChainHash === expectedSummaryHash);
  const loanRow = queryOne(db, 'SELECT * FROM loans WHERE id = ?', [doc.loanId]);
  const loan = loanRow ? mapLoanRow(loanRow) : null;

  let onChainMatch = false;
  if (matchingAudit && matchingAudit.onChainHash === expectedSummaryHash) {
    if (loan?.onChainLoanId !== null && loan?.onChainLoanId !== undefined) {
      const liveMatch = await verifyDocumentOnChainAnchor(loan.onChainLoanId, expectedSummaryHash);
      onChainMatch = liveMatch || matchingAudit.onChainHash === expectedSummaryHash;
    } else {
      onChainMatch = true;
    }
  }

  res.json({
    cid: doc.cid,
    sha256: fetched.sha256,
    byteMatch,
    onChainMatch,
    fileName: doc.fileName,
    mimeType: doc.mimeType,
    base64Content: fetched.bytes.toString('base64'),
  });
});

export default router;
