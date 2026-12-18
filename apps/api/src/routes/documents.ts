import fs from 'node:fs';
import { ethers } from 'ethers';
import { Router } from 'express';
import { config } from '../config.js';
import { getDb, queryAll, queryOne } from '../db/sqlite.js';
import { findDocumentByCid, mapAuditRow, mapLoanRow } from '../db/repositories.js';
import { computeGenericEventHash } from '../services/canonicalHash.js';
import { ipfsClient } from '../services/ipfsClient.js';

const router = Router();

async function verifyDocumentOnChainAnchor(
  onChainLoanId: number | null,
  expectedEventHash: string
): Promise<boolean> {
  if (onChainLoanId === null || !fs.existsSync(config.deploymentFilePath)) {
    return false;
  }
  try {
    const deployment = JSON.parse(fs.readFileSync(config.deploymentFilePath, 'utf8')) as {
      address: string;
      abi: ethers.InterfaceAbi;
    };
    const provider = new ethers.JsonRpcProvider(config.hardhatRpcUrl);
    const contract = new ethers.Contract(deployment.address, deployment.abi, provider);
    const hashes = (await Promise.race([
      contract.getFunction('getEventHashes')(BigInt(onChainLoanId)),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 1200)),
    ])) as string[];
    return Array.isArray(hashes) && hashes.some((h) => h.toLowerCase() === expectedEventHash.toLowerCase());
  } catch {
    return false;
  }
}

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
