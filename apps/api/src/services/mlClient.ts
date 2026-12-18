import type { LoanNumericFeatures, MlPredictResponse } from '@mitraloan/shared';
import { config } from '../config.js';

export interface MlModelInfoResponse {
  modelName: string;
  modelVersion: string;
  protectedAttributesExcluded: string[];
  featureNames: Array<keyof LoanNumericFeatures>;
}

const FALLBACK_MODEL_INFO: MlModelInfoResponse = {
  modelName: 'MitraLoan-FairCredit-LR-IF',
  modelVersion: '1.0.0',
  protectedAttributesExcluded: ['age', 'gender', 'caste', 'religion', 'region'],
  featureNames: [
    'monthlyIncome',
    'monthlyExpenses',
    'existingDebtObligations',
    'requestedAmount',
    'tenureMonths',
    'businessVintageMonths',
    'avgMonthlyDigitalTxnVolume',
    'pastOnTimeRepaymentRatio',
  ],
};

export async function isMlReachable(): Promise<boolean> {
  try {
    const res = await fetch(`${config.mlServiceUrl}/health`, {
      signal: AbortSignal.timeout(1200),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getMlModelInfo(): Promise<MlModelInfoResponse> {
  try {
    const res = await fetch(`${config.mlServiceUrl}/model-info`, {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) {
      return (await res.json()) as MlModelInfoResponse;
    }
  } catch {
    // Deterministic fallback if ML service isn't started yet
  }
  return FALLBACK_MODEL_INFO;
}

export async function scoreLoanApplication(
  features: LoanNumericFeatures
): Promise<MlPredictResponse> {
  try {
    const res = await fetch(`${config.mlServiceUrl}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(features),
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      return (await res.json()) as MlPredictResponse;
    }
  } catch {
    // Deterministic local fallback if ML service isn't started yet
  }

  const dti =
    (features.existingDebtObligations +
      features.requestedAmount / Math.max(features.tenureMonths, 1)) /
    Math.max(features.monthlyIncome, 1);
  const pdScore = Number(
    Math.min(0.95, Math.max(0.05, 0.35 + 0.35 * dti - 0.3 * features.pastOnTimeRepaymentRatio)).toFixed(4)
  );
  const creditScore = Math.max(300, Math.min(900, Math.round(900 - pdScore * 600)));
  const riskTier =
    pdScore < 0.22 ? 'LOW' : pdScore < 0.45 ? 'MEDIUM' : pdScore < 0.7 ? 'HIGH' : 'CRITICAL';

  return {
    pdScore,
    creditScore,
    riskTier,
    anomalyFlag: dti > 0.85,
    topDrivers: [
      {
        feature: 'pastOnTimeRepaymentRatio',
        label: 'Past On-Time Repayment Ratio',
        impact: -0.25,
        direction: 'DECREASES_RISK',
        value: features.pastOnTimeRepaymentRatio,
      },
    ],
    explanationSummary: `Fallback risk estimate: tier ${riskTier} (PD ${pdScore}, score ${creditScore}).`,
  };
}
