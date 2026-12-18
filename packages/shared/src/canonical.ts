import type { LoanApplication } from './types.js';

/**
 * Deterministic canonical JSON stringify with recursively sorted object keys.
 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const entries = sortedKeys
    .filter((k) => obj[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

/**
 * Immutable Event #1 (`APPLICATION_SUBMITTED`) projection.
 * Explicitly EXCLUDES mutable lifecycle fields (`status`, `totalRepaid`, `updatedAt`,
 * `disbursedAmount`, `interestAmount`, `totalDue`, `lenderId`, `onChainLoanId`)
 * so normal loan lifecycle transitions stay VERIFIED while `simulate-tamper`
 * on an immutable field cleanly triggers TAMPER_DETECTED.
 */
export interface ImmutableApplicationPayload {
  id: string;
  borrowerId: string;
  borrowerDid: string;
  borrowerEvmAddress: string;
  productId: string;
  purpose: string;
  monthlyIncome: number;
  monthlyExpenses: number;
  existingDebtObligations: number;
  requestedAmount: number;
  tenureMonths: number;
  businessVintageMonths: number;
  avgMonthlyDigitalTxnVolume: number;
  pastOnTimeRepaymentRatio: number;
  createdAt: string;
}

export function extractImmutableApplicationPayload(
  loan: Pick<
    LoanApplication,
    | 'id'
    | 'borrowerId'
    | 'borrowerDid'
    | 'borrowerEvmAddress'
    | 'productId'
    | 'purpose'
    | 'monthlyIncome'
    | 'monthlyExpenses'
    | 'existingDebtObligations'
    | 'requestedAmount'
    | 'tenureMonths'
    | 'businessVintageMonths'
    | 'avgMonthlyDigitalTxnVolume'
    | 'pastOnTimeRepaymentRatio'
    | 'createdAt'
  >
): ImmutableApplicationPayload {
  return {
    id: loan.id,
    borrowerId: loan.borrowerId,
    borrowerDid: loan.borrowerDid,
    borrowerEvmAddress: loan.borrowerEvmAddress,
    productId: loan.productId,
    purpose: loan.purpose,
    monthlyIncome: loan.monthlyIncome,
    monthlyExpenses: loan.monthlyExpenses,
    existingDebtObligations: loan.existingDebtObligations,
    requestedAmount: loan.requestedAmount,
    tenureMonths: loan.tenureMonths,
    businessVintageMonths: loan.businessVintageMonths,
    avgMonthlyDigitalTxnVolume: loan.avgMonthlyDigitalTxnVolume,
    pastOnTimeRepaymentRatio: loan.pastOnTimeRepaymentRatio,
    createdAt: loan.createdAt,
  };
}

export function serializeImmutableApplication(
  loan: Parameters<typeof extractImmutableApplicationPayload>[0]
): string {
  return canonicalStringify(extractImmutableApplicationPayload(loan));
}
