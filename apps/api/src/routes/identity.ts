import { Router } from 'express';
import { z } from 'zod';
import type { VerifiableCredential } from '@mitraloan/shared';
import { config } from '../config.js';
import { findUserById } from '../db/repositories.js';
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
  hashPanSalted,
  maskPanForAccount,
  STANDARD_PAN_REGEX,
  validatePanNameMatch,
} from '../services/security.js';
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
      `UPDATE users
       SET kyc_status = ?,
           synthetic_pan_ref = ?,
           masked_pan = COALESCE(masked_pan, ?),
           pan_verified = ?,
           vc_json = ?,
           updated_at = ?
       WHERE id = ?`,
      [
        result.kycStatus,
        result.syntheticPanRef,
        result.verified ? result.syntheticPanRef : null,
        result.verified ? 1 : 0,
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

const onboardingKycSchema = z.object({
  pan: z.string().trim().min(10).max(20),
  fullName: z.string().trim().min(2).max(80).optional(),
});

router.post('/kyc/verify', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = onboardingKycSchema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({
      error: 'INVALID_PAN_FORMAT',
      message: 'Valid 10-character PAN (e.g. ABCPS1234K) is required.',
    });
    return;
  }

  const normalizedPan = parsed.data.pan.toUpperCase();
  if (!STANDARD_PAN_REGEX.test(normalizedPan)) {
    res.status(400).json({
      error: 'INVALID_PAN_FORMAT',
      message: 'PAN must match real Indian structure (e.g. ABCPK1234K, 4th letter in PCHABGJLFT).',
    });
    return;
  }

  try {
    const applicantName = (
      parsed.data.fullName?.trim() ||
      req.user.fullName?.trim() ||
      req.user.name
    ).trim();

    if (!validatePanNameMatch(normalizedPan, applicantName)) {
      res.status(422).json({
        verified: false,
        kycStatus: 'FAILED',
        nameMatch: false,
        registeredName: applicantName,
        error: 'PAN_NAME_MISMATCH',
        message: 'PAN holder name mismatch: 5th character does not match applicant name',
        reason: 'PAN holder name mismatch: 5th character does not match applicant name',
      });
      return;
    }

    const maskedPan = maskPanForAccount(normalizedPan);
    const panHash = hashPanSalted(normalizedPan);

    let verified = true;
    let kycStatus: 'VERIFIED' | 'FAILED' = 'VERIFIED';
    let providerName = 'pan-kyc-engine';
    let mode: 'LIVE_API' | 'STANDARD' = 'STANDARD';
    let nameMatch: boolean | null = true;
    let registeredName: string | null = applicantName;
    let reason: string | undefined;

    if (isLiveKycEnabled()) {
      const provider = getKycProvider();
      const liveResult = await provider.verifySyntheticPan(normalizedPan, applicantName);
      verified = liveResult.verified;
      kycStatus = liveResult.kycStatus === 'VERIFIED' ? 'VERIFIED' : 'FAILED';
      providerName = liveResult.provider ?? provider.name;
      mode = 'LIVE_API';
      nameMatch = liveResult.nameMatch ?? true;
      registeredName = liveResult.registeredName ?? applicantName;
      reason = liveResult.reason;
    }

    const db = await getDb();
    const now = new Date().toISOString();

    const vc = verified
      ? issueVerifiableCredential({
          did: req.user.did,
          role: req.user.role,
          phoneNumber: req.user.phoneNumber,
          kycStatus,
          syntheticPanRef: maskedPan,
          evmAddress: req.user.evmAddress,
        })
      : null;

    execSql(
      db,
      `UPDATE users
       SET kyc_status = ?,
           name = ?,
           full_name = ?,
           synthetic_pan_ref = ?,
           masked_pan = ?,
           pan_hash = ?,
           pan_verified = ?,
           mobile_verified = 1,
           vc_json = ?,
           updated_at = ?
       WHERE id = ?`,
      [
        kycStatus,
        applicantName,
        applicantName,
        maskedPan,
        maskedPan,
        panHash,
        verified ? 1 : 0,
        vc ? JSON.stringify(vc) : null,
        now,
        req.user.id,
      ]
    );

    const updatedUser = findUserById(db, req.user.id);
    res.json({
      verified,
      kycStatus,
      kycStatusLabel: verified && nameMatch ? 'Verified · Name Match' : kycStatus,
      maskedPan,
      syntheticPanRef: maskedPan,
      mode,
      provider: providerName,
      nameMatch,
      registeredName,
      message: verified
        ? `PAN & KYC verified (${maskedPan}). Signed Ed25519 Verifiable Credential issued.`
        : reason ?? 'PAN verification failed.',
      vc,
      user: updatedUser,
      ...(reason ? { reason } : {}),
    });
  } catch (err) {
    if (err instanceof InvalidPanFormatError) {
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
