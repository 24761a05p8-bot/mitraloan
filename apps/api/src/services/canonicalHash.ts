import crypto from 'node:crypto';
import {
  canonicalStringify,
  serializeImmutableApplication,
  type LoanApplication,
} from '@mitraloan/shared';

export function sha256Bytes32(input: string): string {
  return `0x${crypto.createHash('sha256').update(input, 'utf8').digest('hex')}`;
}

/**
 * Event #1 (`APPLICATION_SUBMITTED`) canonical hash.
 * Strictly hashes immutable fields only (`id`, `borrowerId`, `borrowerDid`,
 * `borrowerEvmAddress`, `productId`, `purpose`, 8 numeric features, `createdAt`).
 * Excludes `status`, `totalRepaid`, `updatedAt`, etc.
 */
export function computeImmutableApplicationHash(
  loan: Parameters<typeof serializeImmutableApplication>[0]
): string {
  return sha256Bytes32(serializeImmutableApplication(loan));
}

export function computeGenericEventHash(payload: Record<string, unknown>): string {
  return sha256Bytes32(canonicalStringify(payload));
}

export function recomputeAuditEventHash(
  eventType: string,
  loan: LoanApplication,
  payloadSummary: string
): string {
  if (eventType === 'APPLICATION_SUBMITTED') {
    return computeImmutableApplicationHash(loan);
  }
  return sha256Bytes32(payloadSummary);
}
