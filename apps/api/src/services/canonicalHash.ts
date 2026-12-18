import crypto from 'node:crypto';
import { ethers } from 'ethers';
import {
  canonicalStringify,
  serializeImmutableApplication,
  type LoanApplication,
  type RiskAssessment,
} from '@mitraloan/shared';

export function keccak256Bytes32(input: string): string {
  return ethers.keccak256(ethers.toUtf8Bytes(input));
}

export function sha256Bytes32(input: string): string {
  return `0x${crypto.createHash('sha256').update(input, 'utf8').digest('hex')}`;
}

/**
 * Event #1 (`APPLICATION_SUBMITTED`) canonical keccak256 hash.
 * Strictly hashes immutable fields only (`id`, `borrowerId`, `borrowerDid`,
 * `borrowerEvmAddress`, `productId`, `purpose`, 8 numeric features, `createdAt`).
 * Excludes `status`, `totalRepaid`, `updatedAt`, `disbursedAmount`, `interestAmount`, `totalDue`.
 */
export function computeImmutableApplicationHash(
  loan: Parameters<typeof serializeImmutableApplication>[0]
): string {
  return keccak256Bytes32(serializeImmutableApplication(loan));
}

export function computeGenericEventHash(payload: Record<string, unknown>): string {
  return keccak256Bytes32(canonicalStringify(payload));
}

export function recomputeAuditEventHash(
  eventType: string,
  loan: LoanApplication,
  payloadSummary: string,
  riskAssessment?: RiskAssessment | null
): string {
  if (eventType === 'APPLICATION_SUBMITTED') {
    return computeImmutableApplicationHash(loan);
  }

  if (eventType === 'RISK_ASSESSED') {
    if (riskAssessment) {
      return computeGenericEventHash({
        loanId: riskAssessment.loanId,
        pdScore: riskAssessment.pdScore,
        creditScore: riskAssessment.creditScore,
        riskTier: riskAssessment.riskTier,
      });
    }
    try {
      const parsed = JSON.parse(payloadSummary) as Record<string, unknown>;
      return computeGenericEventHash({
        loanId: parsed.loanId,
        pdScore: parsed.pdScore,
        creditScore: parsed.creditScore,
        riskTier: parsed.riskTier,
      });
    } catch {
      return keccak256Bytes32(payloadSummary);
    }
  }

  try {
    const parsed = JSON.parse(payloadSummary) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return computeGenericEventHash(parsed);
    }
  } catch {
    // Non-JSON summary falls back to direct keccak256 digest
  }

  return keccak256Bytes32(payloadSummary);
}
