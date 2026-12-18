"""Deterministic synthetic borrower dataset generator for MitraLoan fair underwriting."""

from __future__ import annotations

from pathlib import Path
import sys

import numpy as np
import pandas as pd

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.features import (
    BASE_FEATURE_NAMES,
    DATASET_PATH,
    add_derived_features,
)

TENURE_OPTIONS = np.array([3, 6, 12, 18, 24, 36], dtype=int)


def generate_synthetic_dataset(
    n_rows: int = 2500,
    seed: int = 42,
    anomaly_fraction: float = 0.05,
    output_path: Path = DATASET_PATH,
) -> pd.DataFrame:
    """Generate a deterministic synthetic MSME loan dataset with zero protected attributes."""
    rng = np.random.default_rng(seed)

    # 1. Generate 8 strictly non-protected numeric borrower & cashflow features
    monthly_income = np.round(rng.uniform(12_000.0, 160_000.0, n_rows), 2)
    expense_ratio = rng.uniform(0.32, 0.84, n_rows)
    monthly_expenses = np.round(monthly_income * expense_ratio, 2)
    debt_ratio = rng.beta(1.5, 5.0, n_rows) * 0.55
    existing_debt = np.round(monthly_income * debt_ratio, 2)

    tenure_months = rng.choice(TENURE_OPTIONS, size=n_rows, p=[0.10, 0.22, 0.30, 0.16, 0.14, 0.08])
    requested_multiplier = rng.uniform(0.6, 5.2, n_rows)
    requested_amount = np.round(np.clip(monthly_income * requested_multiplier, 10_000.0, 500_000.0), 2)

    business_vintage = rng.integers(1, 121, size=n_rows)
    digital_multiplier = rng.uniform(0.15, 1.35, n_rows)
    avg_digital_vol = np.round(monthly_income * digital_multiplier, 2)

    # Skewed toward healthy repayment history with a realistic risk tail
    past_on_time_ratio = np.round(np.clip(rng.beta(7.5, 1.6, n_rows), 0.10, 1.0), 4)

    # 2. Inject ~5% synthetic anomalous applications (extreme DTI / expense / ticket mismatches)
    n_anomalies = max(1, int(round(n_rows * anomaly_fraction)))
    anomaly_indices = rng.choice(n_rows, size=n_anomalies, replace=False)
    is_anomaly = np.zeros(n_rows, dtype=int)
    is_anomaly[anomaly_indices] = 1

    half = n_anomalies // 2
    high_dti_idx = anomaly_indices[:half]
    mismatch_idx = anomaly_indices[half:]

    # Type A anomalies: severe debt burden + oversized loan on short tenure
    monthly_income[high_dti_idx] = np.round(rng.uniform(10_000.0, 28_000.0, len(high_dti_idx)), 2)
    monthly_expenses[high_dti_idx] = np.round(monthly_income[high_dti_idx] * rng.uniform(0.88, 1.15, len(high_dti_idx)), 2)
    existing_debt[high_dti_idx] = np.round(monthly_income[high_dti_idx] * rng.uniform(0.65, 1.10, len(high_dti_idx)), 2)
    requested_amount[high_dti_idx] = np.round(rng.uniform(280_000.0, 500_000.0, len(high_dti_idx)), 2)
    tenure_months[high_dti_idx] = rng.choice(np.array([3, 6]), size=len(high_dti_idx))
    past_on_time_ratio[high_dti_idx] = np.round(rng.uniform(0.05, 0.45, len(high_dti_idx)), 4)

    # Type B anomalies: implausible digital volume vs income or newborn business asking max ticket
    business_vintage[mismatch_idx] = rng.integers(0, 3, size=len(mismatch_idx))
    requested_amount[mismatch_idx] = np.round(rng.uniform(350_000.0, 500_000.0, len(mismatch_idx)), 2)
    avg_digital_vol[mismatch_idx] = np.round(rng.uniform(0.0, 2_500.0, len(mismatch_idx)), 2)
    monthly_expenses[mismatch_idx] = np.round(monthly_income[mismatch_idx] * rng.uniform(0.90, 1.25, len(mismatch_idx)), 2)
    past_on_time_ratio[mismatch_idx] = np.round(rng.uniform(0.15, 0.55, len(mismatch_idx)), 4)

    df = pd.DataFrame(
        {
            "monthlyIncome": monthly_income,
            "monthlyExpenses": monthly_expenses,
            "existingDebtObligations": existing_debt,
            "requestedAmount": requested_amount,
            "tenureMonths": tenure_months.astype(int),
            "businessVintageMonths": business_vintage.astype(int),
            "avgMonthlyDigitalTxnVolume": avg_digital_vol,
            "pastOnTimeRepaymentRatio": past_on_time_ratio,
        },
        columns=BASE_FEATURE_NAMES,
    )
    df = add_derived_features(df)

    # 3. Smooth latent logistic default model + Gaussian noise calibrated to ~15% default rate
    surplus_ratio = (df["monthlyIncome"] - df["monthlyExpenses"]) / np.maximum(df["monthlyIncome"], 1.0)
    digital_coverage = df["avgMonthlyDigitalTxnVolume"] / np.maximum(df["monthlyIncome"], 1.0)

    latent_logit = (
        2.35 * df["debt_to_income_ratio"].to_numpy()
        + 1.35 * df["loan_to_annual_income"].to_numpy()
        - 4.60 * df["pastOnTimeRepaymentRatio"].to_numpy()
        - 1.85 * surplus_ratio.to_numpy()
        - 0.015 * df["businessVintageMonths"].to_numpy()
        - 0.55 * np.minimum(digital_coverage.to_numpy(), 1.5)
        + 0.018 * df["tenureMonths"].to_numpy()
        + 1.72
        + rng.normal(0.0, 0.45, size=n_rows)
    )
    default_prob = 1.0 / (1.0 + np.exp(-latent_logit))
    default_label = rng.binomial(1, np.clip(default_prob, 0.005, 0.995)).astype(int)

    df["default_label"] = default_label
    df["is_synthetic_anomaly"] = is_anomaly

    output_path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(output_path, index=False)
    return df


if __name__ == "__main__":
    generated = generate_synthetic_dataset()
    default_rate = float(generated["default_label"].mean())
    anomaly_rate = float(generated["is_synthetic_anomaly"].mean())
    print(
        f"Generated {len(generated)} rows at {DATASET_PATH} | "
        f"default_rate={default_rate:.4f} ({int(generated['default_label'].sum())} defaults) | "
        f"anomaly_rate={anomaly_rate:.4f} ({int(generated['is_synthetic_anomaly'].sum())} anomalies)"
    )
