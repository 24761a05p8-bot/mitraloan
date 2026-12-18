"""FastAPI explainable credit risk and anomaly detection service for MitraLoan (:8001)."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Literal

import joblib
import numpy as np
from fastapi import FastAPI
from pydantic import AliasChoices, BaseModel, ConfigDict, Field

from app.features import (
    ANOMALY_MODEL_PATH,
    ARTIFACTS_DIR,
    BASE_FEATURE_NAMES,
    CREDIT_MODEL_PATH,
    FEATURE_LABELS,
    MODEL_FEATURE_NAMES,
    MODEL_META_PATH,
    MODEL_NAME,
    MODEL_VERSION,
    PROTECTED_ATTRIBUTES_EXCLUDED,
    build_feature_matrix,
)
from app.train import train_and_save


class PredictRequest(BaseModel):
    """Strictly 8 non-protected numeric underwriting features (accepts camelCase or snake_case)."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    monthlyIncome: float = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("monthlyIncome", "monthly_income"),
    )
    monthlyExpenses: float = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("monthlyExpenses", "monthly_expenses"),
    )
    existingDebtObligations: float = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("existingDebtObligations", "existing_debt_obligations", "existingEmi", "existing_emi"),
    )
    requestedAmount: float = Field(
        ...,
        gt=0,
        validation_alias=AliasChoices("requestedAmount", "requested_amount"),
    )
    tenureMonths: int = Field(
        ...,
        ge=1,
        le=120,
        validation_alias=AliasChoices("tenureMonths", "tenure_months"),
    )
    businessVintageMonths: int = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("businessVintageMonths", "business_vintage_months"),
    )
    avgMonthlyDigitalTxnVolume: float = Field(
        ...,
        ge=0,
        validation_alias=AliasChoices("avgMonthlyDigitalTxnVolume", "avg_monthly_digital_txn_volume"),
    )
    pastOnTimeRepaymentRatio: float = Field(
        ...,
        ge=0.0,
        le=1.0,
        validation_alias=AliasChoices("pastOnTimeRepaymentRatio", "past_on_time_repayment_ratio"),
    )


class RiskDriver(BaseModel):
    feature: str
    label: str
    impact: float
    impactPoints: float
    direction: Literal["INCREASES_RISK", "DECREASES_RISK"]
    impactDirection: Literal["POSITIVE", "NEGATIVE"]
    value: float


class PredictResponse(BaseModel):
    pdScore: float
    creditScore: int
    riskTier: Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]
    anomalyFlag: bool
    anomalyStatus: Literal["NORMAL", "ANOMALY_REVIEW"]
    anomalyScore: float
    modelVersion: str
    intercept: float
    logit: float
    baseCreditScore: float
    topDrivers: list[RiskDriver]
    featureContributions: list[RiskDriver]
    explanationSummary: str


def _sigmoid(x: float) -> float:
    if x >= 0:
        z = math.exp(-x)
        return 1.0 / (1.0 + z)
    z = math.exp(x)
    return z / (1.0 + z)


def _classify_risk_tier(pd_score: float) -> Literal["LOW", "MEDIUM", "HIGH", "CRITICAL"]:
    if pd_score < 0.22:
        return "LOW"
    if pd_score < 0.48:
        return "MEDIUM"
    if pd_score < 0.70:
        return "HIGH"
    return "CRITICAL"


class FairCreditService:
    """Loads persisted LogisticRegression + IsolationForest pipelines for explainable scoring."""

    def __init__(self, artifacts_dir: Path = ARTIFACTS_DIR) -> None:
        self.artifacts_dir = artifacts_dir
        self.credit_path = artifacts_dir / CREDIT_MODEL_PATH.name
        self.anomaly_path = artifacts_dir / ANOMALY_MODEL_PATH.name
        self.meta_path = artifacts_dir / MODEL_META_PATH.name

        if not (self.credit_path.exists() and self.anomaly_path.exists() and self.meta_path.exists()):
            train_and_save(artifacts_dir=artifacts_dir)

        self.credit_pipeline = joblib.load(self.credit_path)
        self.anomaly_pipeline = joblib.load(self.anomaly_path)
        with self.meta_path.open("r", encoding="utf-8") as fh:
            self.metadata: dict[str, Any] = json.load(fh)
        self.loaded = True

    def model_info(self) -> dict[str, Any]:
        return {
            "modelName": self.metadata.get("modelName", MODEL_NAME),
            "modelVersion": self.metadata.get("modelVersion", MODEL_VERSION),
            "protectedAttributesExcluded": self.metadata.get(
                "protectedAttributesExcluded", PROTECTED_ATTRIBUTES_EXCLUDED
            ),
            "featureNames": self.metadata.get("featureNames", BASE_FEATURE_NAMES),
            "derivedFeatures": self.metadata.get("derivedFeatures", []),
            "modelFeatureNames": self.metadata.get("modelFeatureNames", MODEL_FEATURE_NAMES),
            "datasetSize": self.metadata.get("datasetSize"),
            "defaultRate": self.metadata.get("defaultRate"),
            "anomalyRate": self.metadata.get("anomalyRate"),
            "cvMetrics": self.metadata.get("cvMetrics", {}),
            "thresholds": self.metadata.get("thresholds", {}),
            "knownLimitations": self.metadata.get("knownLimitations", []),
            "trainedAt": self.metadata.get("trainedAt"),
        }

    def predict(self, req: PredictRequest) -> PredictResponse:
        vec = build_feature_matrix(req.model_dump())

        scaler = self.credit_pipeline.named_steps["scaler"]
        clf = self.credit_pipeline.named_steps["clf"]

        z_vec = scaler.transform(vec)[0]
        coefs = clf.coef_[0]
        intercept = float(clf.intercept_[0])
        contribs = coefs * z_vec
        logit = intercept + float(np.sum(contribs))
        pd_raw = _sigmoid(logit)

        credit_score = int(round(900.0 - pd_raw * 600.0))
        credit_score = max(300, min(900, credit_score))
        risk_tier = _classify_risk_tier(pd_raw)

        # Exact additive score decomposition from baseline intercept probability
        base_pd = _sigmoid(intercept)
        base_score = 900.0 - 600.0 * base_pd
        raw_score = 900.0 - 600.0 * pd_raw
        delta_score = raw_score - base_score
        delta_logit = float(np.sum(contribs))

        is_anomaly = bool(self.anomaly_pipeline.predict(vec)[0] == -1)
        anomaly_status: Literal["NORMAL", "ANOMALY_REVIEW"] = (
            "ANOMALY_REVIEW" if is_anomaly else "NORMAL"
        )
        anomaly_score = float(self.anomaly_pipeline.decision_function(vec)[0])

        drivers: list[RiskDriver] = []
        for idx, feat_name in enumerate(MODEL_FEATURE_NAMES):
            c_i = float(contribs[idx])
            if abs(delta_logit) > 1e-12:
                impact_pts = delta_score * (c_i / delta_logit)
            else:
                impact_pts = 0.0

            increases_risk = c_i > 0.0
            drivers.append(
                RiskDriver(
                    feature=feat_name,
                    label=FEATURE_LABELS[feat_name],
                    impact=round(c_i, 6),
                    impactPoints=round(impact_pts, 2),
                    direction="INCREASES_RISK" if increases_risk else "DECREASES_RISK",
                    impactDirection="NEGATIVE" if increases_risk else "POSITIVE",
                    value=round(float(vec[0, idx]), 4),
                )
            )

        ranked_drivers = sorted(drivers, key=lambda d: abs(d.impact), reverse=True)
        top_5 = ranked_drivers[:5]

        lead = top_5[0]
        second = top_5[1]
        summary = (
            f"Risk tier {risk_tier} (PD {pd_raw:.4f}, credit score {credit_score}). "
            f"Primary drivers: {lead.label} ({lead.direction.lower().replace('_', ' ')}, {lead.impactPoints:+.1f} pts) "
            f"and {second.label} ({second.direction.lower().replace('_', ' ')}, {second.impactPoints:+.1f} pts)."
        )
        if is_anomaly:
            summary += " Statistical outlier pattern flagged for lender review (ANOMALY_REVIEW)."

        return PredictResponse(
            pdScore=round(pd_raw, 4),
            creditScore=credit_score,
            riskTier=risk_tier,
            anomalyFlag=is_anomaly,
            anomalyStatus=anomaly_status,
            anomalyScore=round(anomaly_score, 4),
            modelVersion=str(self.metadata.get("modelVersion", MODEL_VERSION)),
            intercept=round(intercept, 6),
            logit=round(logit, 6),
            baseCreditScore=round(base_score, 2),
            topDrivers=top_5,
            featureContributions=ranked_drivers,
            explanationSummary=summary,
        )


service = FairCreditService()
app = FastAPI(
    title="MitraLoan Fair Credit ML Service",
    version=MODEL_VERSION,
    description="Deterministic, non-protected LogisticRegression & IsolationForest scoring engine.",
)


@app.get("/health")
def health() -> dict[str, object]:
    return {
        "status": "ok",
        "ok": True,
        "service": "mitraloan-ml",
        "modelLoaded": service.loaded,
    }


@app.get("/model-info")
def model_info() -> dict[str, Any]:
    return service.model_info()


@app.post("/predict", response_model=PredictResponse)
def predict(payload: PredictRequest) -> PredictResponse:
    return service.predict(payload)
