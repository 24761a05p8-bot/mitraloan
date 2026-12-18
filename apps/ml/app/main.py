from __future__ import annotations

from typing import Literal
import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel, Field
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

FEATURE_NAMES: list[str] = [
    "monthlyIncome",
    "monthlyExpenses",
    "existingDebtObligations",
    "requestedAmount",
    "tenureMonths",
    "businessVintageMonths",
    "avgMonthlyDigitalTxnVolume",
    "pastOnTimeRepaymentRatio",
]

FEATURE_LABELS: dict[str, str] = {
    "monthlyIncome": "Monthly Income",
    "monthlyExpenses": "Monthly Expenses",
    "existingDebtObligations": "Existing Debt Obligations",
    "requestedAmount": "Requested Loan Amount",
    "tenureMonths": "Loan Tenure (Months)",
    "businessVintageMonths": "Business Vintage (Months)",
    "avgMonthlyDigitalTxnVolume": "Avg Monthly Digital Txn Volume",
    "pastOnTimeRepaymentRatio": "Past On-Time Repayment Ratio",
}


class PredictRequest(BaseModel):
    monthlyIncome: float = Field(..., ge=0)
    monthlyExpenses: float = Field(..., ge=0)
    existingDebtObligations: float = Field(..., ge=0)
    requestedAmount: float = Field(..., gt=0)
    tenureMonths: int = Field(..., ge=1, le=120)
    businessVintageMonths: int = Field(..., ge=0)
    avgMonthlyDigitalTxnVolume: float = Field(..., ge=0)
    pastOnTimeRepaymentRatio: float = Field(..., ge=0.0, le=1.0)


class RiskDriver(BaseModel):
    feature: str
    label: str
    impact: float
    direction: Literal["INCREASES_RISK", "DECREASES_RISK"]
    value: float


class PredictResponse(BaseModel):
    pdScore: float
    creditScore: int
    riskTier: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    anomalyFlag: bool
    topDrivers: list[RiskDriver]
    explanationSummary: str


class FairCreditModel:
    """Deterministic local-first baseline risk & anomaly model trained on synthetic MSME features."""

    def __init__(self) -> None:
        rng = np.random.default_rng(2026)
        n = 600
        monthly_income = rng.uniform(18000, 180000, n)
        monthly_expenses = monthly_income * rng.uniform(0.35, 0.85, n)
        existing_debt = monthly_income * rng.uniform(0.0, 0.45, n)
        requested_amount = monthly_income * rng.uniform(1.0, 8.0, n)
        tenure_months = rng.integers(3, 37, n).astype(float)
        vintage = rng.integers(3, 120, n).astype(float)
        digital_vol = monthly_income * rng.uniform(0.25, 1.3, n)
        repay_ratio = np.clip(rng.normal(0.84, 0.14, n), 0.1, 1.0)

        X = np.column_stack(
            [
                monthly_income,
                monthly_expenses,
                existing_debt,
                requested_amount,
                tenure_months,
                vintage,
                digital_vol,
                repay_ratio,
            ]
        )

        # Synthetic risk logit
        dti = (existing_debt + requested_amount / tenure_months) / np.maximum(monthly_income, 1.0)
        surplus_ratio = (monthly_income - monthly_expenses) / np.maximum(monthly_income, 1.0)
        logit = (
            1.8 * dti
            - 2.2 * repay_ratio
            - 1.1 * surplus_ratio
            - 0.01 * vintage
            + 0.45
        )
        probs = 1.0 / (1.0 + np.exp(-logit))
        y = (probs > 0.45).astype(int)

        self.scaler = StandardScaler()
        X_scaled = self.scaler.fit_transform(X)

        self.clf = LogisticRegression(random_state=2026, max_iter=500)
        self.clf.fit(X_scaled, y)

        self.anomaly = IsolationForest(contamination=0.05, random_state=2026)
        self.anomaly.fit(X_scaled)

    def predict(self, req: PredictRequest) -> PredictResponse:
        vec = np.array([[getattr(req, f) for f in FEATURE_NAMES]], dtype=float)
        vec_scaled = self.scaler.transform(vec)
        pd_score = float(np.clip(self.clf.predict_proba(vec_scaled)[0, 1], 0.01, 0.99))
        credit_score = int(round(900 - pd_score * 600))
        credit_score = max(300, min(900, credit_score))

        if pd_score < 0.22:
            risk_tier: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"] = "LOW"
        elif pd_score < 0.45:
            risk_tier = "MEDIUM"
        elif pd_score < 0.70:
            risk_tier = "HIGH"
        else:
            risk_tier = "CRITICAL"

        anomaly_flag = bool(self.anomaly.predict(vec_scaled)[0] == -1)

        # Linear log-odds contributions per feature
        coefs = self.clf.coef_[0]
        contribs = vec_scaled[0] * coefs
        ranked_indices = np.argsort(np.abs(contribs))[::-1][:3]
        top_drivers = [
            RiskDriver(
                feature=FEATURE_NAMES[idx],
                label=FEATURE_LABELS[FEATURE_NAMES[idx]],
                impact=round(float(contribs[idx]), 4),
                direction="INCREASES_RISK" if contribs[idx] > 0 else "DECREASES_RISK",
                value=float(vec[0, idx]),
            )
            for idx in ranked_indices
        ]

        lead = top_drivers[0]
        summary = (
            f"Risk tier {risk_tier} (PD {pd_score:.2f}, score {credit_score}). "
            f"Primary driver: {lead.label} ({lead.direction.lower().replace('_', ' ')})."
        )
        if anomaly_flag:
            summary += " Statistical outlier pattern flagged for lender review."

        return PredictResponse(
            pdScore=round(pd_score, 4),
            creditScore=credit_score,
            riskTier=risk_tier,
            anomalyFlag=anomaly_flag,
            topDrivers=top_drivers,
            explanationSummary=summary,
        )


model = FairCreditModel()
app = FastAPI(title="MitraLoan Fair Credit ML Service", version="1.0.0")


@app.get("/health")
def health() -> dict[str, object]:
    return {"status": "ok", "service": "mitraloan-ml", "modelLoaded": True}


@app.get("/model-info")
def model_info() -> dict[str, object]:
    return {
        "modelName": "MitraLoan-FairCredit-LR-IF",
        "modelVersion": "1.0.0",
        "protectedAttributesExcluded": ["age", "gender", "caste", "religion", "region"],
        "featureNames": FEATURE_NAMES,
    }


@app.post("/predict", response_model=PredictResponse)
def predict(payload: PredictRequest) -> PredictResponse:
    return model.predict(payload)
