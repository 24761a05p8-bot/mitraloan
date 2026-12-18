import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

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
  currentKey?: string
): { field: string; kind: 'PAN' | 'AADHAAR' } | null {
  if (currentKey && SKIP_SCAN_KEYS.has(currentKey)) {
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
      const hit = findRealPiiInPayload(value[i], `${currentKey ?? 'item'}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }

  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const hit = findRealPiiInPayload(v, k);
      if (hit) return hit;
    }
  }

  return null;
}

export function piiRegexGuard(req: Request, res: Response, next: NextFunction): void {
  const bodyHit = findRealPiiInPayload(req.body);
  if (bodyHit) {
    res.status(400).json({
      error: 'REAL_PII_BLOCKED',
      message: `Real Indian ${bodyHit.kind} detected in '${bodyHit.field}'. Only synthetic demo tokens are permitted.`,
    });
    return;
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
