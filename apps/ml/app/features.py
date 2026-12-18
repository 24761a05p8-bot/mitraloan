"""Shared non-protected feature definitions and deterministic engineering helpers for MitraLoan."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Mapping

import numpy as np
import pandas as pd

ML_ROOT: Path = Path(__file__).resolve().parent.parent
DATA_DIR: Path = ML_ROOT / "data"
ARTIFACTS_DIR: Path = ML_ROOT / "artifacts"
DATASET_PATH: Path = DATA_DIR / "synthetic_loans.csv"
CREDIT_MODEL_PATH: Path = ARTIFACTS_DIR / "credit_model.joblib"
ANOMALY_MODEL_PATH: Path = ARTIFACTS_DIR / "anomaly_model.joblib"
MODEL_META_PATH: Path = ARTIFACTS_DIR / "model_meta.json"

MODEL_NAME = "MitraLoan-FairCredit-LR-IF"
MODEL_VERSION = "1.0.0"

# Strictly 8 frozen non-protected numeric features matching packages/shared/src/types.ts
BASE_FEATURE_NAMES: list[str] = [
    "monthlyIncome",
    "monthlyExpenses",
    "existingDebtObligations",
    "requestedAmount",
    "tenureMonths",
    "businessVintageMonths",
    "avgMonthlyDigitalTxnVolume",
    "pastOnTimeRepaymentRatio",
]

# Deterministic domain-engineered ratios computed inside the ML pipeline
DERIVED_FEATURE_NAMES: list[str] = [
    "debt_to_income_ratio",
    "loan_to_annual_income",
]

MODEL_FEATURE_NAMES: list[str] = BASE_FEATURE_NAMES + DERIVED_FEATURE_NAMES

FEATURE_LABELS: dict[str, str] = {
    "monthlyIncome": "Monthly Income",
    "monthlyExpenses": "Monthly Expenses",
    "existingDebtObligations": "Existing Debt Obligations",
    "requestedAmount": "Requested Loan Amount",
    "tenureMonths": "Loan Tenure (Months)",
    "businessVintageMonths": "Business Vintage (Months)",
    "avgMonthlyDigitalTxnVolume": "Avg Monthly Digital Txn Volume",
    "pastOnTimeRepaymentRatio": "Past On-Time Repayment Ratio",
    "debt_to_income_ratio": "Debt-to-Income Ratio",
    "loan_to_annual_income": "Loan-to-Annual-Income Ratio",
}

PROTECTED_ATTRIBUTES_EXCLUDED: list[str] = [
    "age",
    "gender",
    "caste",
    "religion",
    "region",
    "maritalStatus",
    "pinCode",
    "name",
    "aadhaar",
    "pan",
]

KNOWN_LIMITATIONS: list[str] = [
    "Trained exclusively on a deterministic 2,500-row synthetic MSME borrower dataset (seed=42); not calibrated on live bureau or bank repayment records.",
    "Not approved or validated for real-world credit underwriting, pricing, or regulatory decisioning.",
    "Linear logistic regression assumes monotonic log-odds relationships after standardization and does not model complex non-linear feature interactions beyond the two engineered debt ratios.",
    "IsolationForest anomaly flagging detects statistical outliers relative to the synthetic training distribution (5% contamination rate) and requires human lender review rather than automatic rejection.",
]


def compute_derived_ratios(
    monthly_income: float | np.ndarray,
    existing_debt_obligations: float | np.ndarray,
    requested_amount: float | np.ndarray,
    tenure_months: float | np.ndarray,
) -> tuple[float | np.ndarray, float | np.ndarray]:
    """Compute debt_to_income_ratio and loan_to_annual_income safely."""
    safe_income = np.maximum(monthly_income, 1.0)
    safe_tenure = np.maximum(tenure_months, 1.0)
    monthly_new_emi = requested_amount / safe_tenure
    dti = (existing_debt_obligations + monthly_new_emi) / safe_income
    lti = requested_amount / (safe_income * 12.0)
    return dti, lti


def add_derived_features(df: pd.DataFrame) -> pd.DataFrame:
    """Return a copy of df with deterministic derived financial ratios appended."""
    out = df.copy()
    dti, lti = compute_derived_ratios(
        out["monthlyIncome"].to_numpy(dtype=float),
        out["existingDebtObligations"].to_numpy(dtype=float),
        out["requestedAmount"].to_numpy(dtype=float),
        out["tenureMonths"].to_numpy(dtype=float),
    )
    out["debt_to_income_ratio"] = np.round(dti, 6)
    out["loan_to_annual_income"] = np.round(lti, 6)
    return out


def build_feature_matrix(payload: Mapping[str, Any]) -> np.ndarray:
    """Build a (1, 10) feature matrix from the 8 input features + 2 derived features."""
    monthly_income = float(payload["monthlyIncome"])
    monthly_expenses = float(payload["monthlyExpenses"])
    existing_debt = float(payload["existingDebtObligations"])
    requested_amount = float(payload["requestedAmount"])
    tenure_months = float(payload["tenureMonths"])
    vintage_months = float(payload["businessVintageMonths"])
    digital_vol = float(payload["avgMonthlyDigitalTxnVolume"])
    repay_ratio = float(payload["pastOnTimeRepaymentRatio"])

    dti, lti = compute_derived_ratios(
        monthly_income,
        existing_debt,
        requested_amount,
        tenure_months,
    )
    return np.array(
        [
            [
                monthly_income,
                monthly_expenses,
                existing_debt,
                requested_amount,
                tenure_months,
                vintage_months,
                digital_vol,
                repay_ratio,
                float(dti),
                float(lti),
            ]
        ],
        dtype=float,
    )
