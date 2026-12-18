import { Router } from 'express';
import { z } from 'zod';
import type { VerifiableCredential } from '@mitraloan/shared';
import { execSql, getDb } from '../db/sqlite.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import {
  InvalidSyntheticTokenError,
  kycProvider,
  RealPiiBlockedError,
} from '../providers/localAdapters.js';
import {
  issueVerifiableCredential,
  verifyVerifiableCredential,
} from '../services/vcService.js';

const router = Router();

const kycBodySchema = z.object({
  syntheticPanRef: z.string().min(4).max(40),
});

router.post('/verify-kyc', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = kycBodySchema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'syntheticPanRef is required' });
    return;
  }

  try {
    const result = await kycProvider.verifySyntheticPan(parsed.data.syntheticPanRef);
    const db = await getDb();
    const now = new Date().toISOString();

    const vc = result.verified
      ? issueVerifiableCredential({
          did: req.user.did,
          role: req.user.role,
          phoneNumber: req.user.phoneNumber,
          kycStatus: result.kycStatus,
          syntheticPanRef: result.syntheticPanRef,
          evmAddress: req.user.evmAddress,
        })
      : null;

    execSql(
      db,
      'UPDATE users SET kyc_status = ?, synthetic_pan_ref = ?, vc_json = ?, updated_at = ? WHERE id = ?',
      [
        result.kycStatus,
        result.syntheticPanRef,
        vc ? JSON.stringify(vc) : null,
        now,
        req.user.id,
      ]
    );

    res.json({
      verified: result.verified,
      kycStatus: result.kycStatus,
      syntheticPanRef: result.syntheticPanRef,
      vc,
      ...(result.reason ? { reason: result.reason } : {}),
    });
  } catch (err) {
    if (err instanceof RealPiiBlockedError || err instanceof InvalidSyntheticTokenError) {
      res.status(400).json({ error: err.code, message: err.message });
      return;
    }
    throw err;
  }
});

router.post('/verify', (req, res) => {
  const vc = (req.body as { vc?: VerifiableCredential })?.vc;
  if (!vc || !vc.proof || !vc.credentialSubject) {
    res.status(400).json({ error: 'INVALID_VC', message: 'vc object with proof is required' });
    return;
  }

  const verification = verifyVerifiableCredential(vc);
  res.json(verification);
});

export default router;
