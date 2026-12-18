import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { isLiveKycEnabled } from '../providers/index.js';

export const REAL_AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
export const REAL_PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/i;

const SKIP_SCAN_KEYS = new Set([
  'proofValue',
  'offChainHash',
  'onChainHash',
  'applicationHash',
  'assessmentHash',
  'sha256',
  'txHash',
  'cid',
  'base64Content',
  'token',
  'idToken',
]);

export function detectRealPii(text: string): 'PAN' | 'AADHAAR' | null {
  if (REAL_PAN_REGEX.test(text)) {
    return 'PAN';
  }
  if (REAL_AADHAAR_REGEX.test(text)) {
    return 'AADHAAR';
  }
  return null;
}

export function findRealPiiInPayload(
  value: unknown,
  currentKey?: string,
  extraSkipKeys?: Set<string>
): { field: string; kind: 'PAN' | 'AADHAAR' } | null {
  if (currentKey && (SKIP_SCAN_KEYS.has(currentKey) || extraSkipKeys?.has(currentKey))) {
    return null;
  }

  if (typeof value === 'string') {
    const kind = detectRealPii(value);
    if (kind) {
      return { field: currentKey ?? 'input', kind };
    }
    return null;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findRealPiiInPayload(value[i], `${currentKey ?? 'item'}[${i}]`, extraSkipKeys);
      if (hit) return hit;
    }
    return null;
  }

  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hit = findRealPiiInPayload(v, k, extraSkipKeys);
      if (hit) return hit;
    }
  }

  return null;
}

export function piiRegexGuard(req: Request, res: Response, next: NextFunction): void {
  const allowPanFieldOnLiveKyc =
    req.method === 'POST' &&
    req.path === '/api/identity/verify-kyc' &&
    isLiveKycEnabled();

  const allowPanOnOnboarding =
    req.method === 'POST' &&
    (req.path === '/api/identity/kyc/verify' || req.path === '/api/auth/register-borrower');

  const bodySkip =
    allowPanFieldOnLiveKyc
      ? new Set(['pan', 'syntheticPanRef'])
      : allowPanOnOnboarding
        ? new Set(['pan'])
        : undefined;

  const bodyHit = findRealPiiInPayload(req.body, undefined, bodySkip);
  if (bodyHit) {
    res.status(400).json({
      error: 'REAL_PII_BLOCKED',
      message: `Unmasked Indian ${bodyHit.kind} detected in '${bodyHit.field}'. Submit sensitive identifiers only through the dedicated KYC verification endpoint.`,
    });
    return;
  }

  if ((allowPanFieldOnLiveKyc || allowPanOnOnboarding) && req.body && typeof req.body === 'object') {
    const bodyObj = req.body as Record<string, unknown>;
    const rawPan = String(bodyObj.pan ?? bodyObj.syntheticPanRef ?? '');
    if (REAL_AADHAAR_REGEX.test(rawPan)) {
      res.status(400).json({
        error: 'REAL_PII_BLOCKED',
        message: "Real Indian AADHAAR detected in 'pan'. Only PAN verification is permitted.",
      });
      return;
    }
  }

  const queryHit = findRealPiiInPayload(req.query);
  if (queryHit) {
    res.status(400).json({
      error: 'REAL_PII_BLOCKED',
      message: `Real Indian ${queryHit.kind} detected in query parameter '${queryHit.field}'.`,
    });
    return;
  }

  next();
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}
