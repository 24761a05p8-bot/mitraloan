import { Router } from 'express';
import { z } from 'zod';
import type { VerifiableCredential } from '@mitraloan/shared';
import { config } from '../config.js';
import { execSql, getDb } from '../db/sqlite.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { getKycProvider, isLiveKycEnabled } from '../providers/index.js';
import {
  InvalidSyntheticTokenError,
  RealPiiBlockedError,
} from '../providers/localAdapters.js';
import {
  InvalidPanFormatError,
  OfficialKycApiError,
} from '../providers/officialKycProvider.js';
import {
  issueVerifiableCredential,
  verifyVerifiableCredential,
} from '../services/vcService.js';

const router = Router();

const kycBodySchema = z
  .object({
    syntheticPanRef: z.string().min(4).max(40).optional(),
    pan: z.string().min(4).max(40).optional(),
    fullName: z.string().min(2).max(80).optional(),
  })
  .refine((data) => Boolean(data.syntheticPanRef || data.pan), {
    message: 'syntheticPanRef or pan is required',
  });

router.get('/kyc-config', (_req, res) => {
  const provider = getKycProvider();
  const liveApi = isLiveKycEnabled();
  res.json({
    kycProvider: config.kycProvider,
    providerName: provider.name,
    liveApi,
    mode: liveApi ? 'LIVE_API' : 'SANDBOX_DEMO',
  });
});

router.post('/verify-kyc', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = kycBodySchema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'syntheticPanRef or pan is required' });
    return;
  }

  try {
    const rawIdentifier = parsed.data.pan ?? parsed.data.syntheticPanRef ?? '';
    const provider = getKycProvider();
    const result = await provider.verifySyntheticPan(
      rawIdentifier,
      parsed.data.fullName ?? req.user.name
    );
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
      mode: result.mode ?? (isLiveKycEnabled() ? 'LIVE_API' : 'SANDBOX_DEMO'),
      provider: result.provider ?? provider.name,
      nameMatch: result.nameMatch ?? null,
      registeredName: result.registeredName ?? null,
      vc,
      ...(result.reason ? { reason: result.reason } : {}),
    });
  } catch (err) {
    if (
      err instanceof RealPiiBlockedError ||
      err instanceof InvalidSyntheticTokenError ||
      err instanceof InvalidPanFormatError
    ) {
      res.status(400).json({ error: err.code, message: err.message });
      return;
    }
    if (err instanceof OfficialKycApiError) {
      res.status(502).json({ error: err.code, message: err.message });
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
