"""Comprehensive test suite for MitraLoan Fair Credit Risk & Anomaly Service."""

from __future__ import annotations

import math

from fastapi.testclient import TestClient
import pandas as pd

from app.features import (
    ANOMALY_MODEL_PATH,
    BASE_FEATURE_NAMES,
    CREDIT_MODEL_PATH,
    DATASET_PATH,
    MODEL_META_PATH,
)
from app.main import app

client = TestClient(app)

LOW_RISK_PAYLOAD = {
    "monthlyIncome": 120000,
    "monthlyExpenses": 40000,
    "existingDebtObligations": 5000,
    "requestedAmount": 80000,
    "tenureMonths": 12,
    "businessVintageMonths": 60,
    "avgMonthlyDigitalTxnVolume": 95000,
    "pastOnTimeRepaymentRatio": 0.98,
}

HIGH_RISK_PAYLOAD = {
    "monthlyIncome": 22000,
    "monthlyExpenses": 19000,
    "existingDebtObligations": 8500,
    "requestedAmount": 240000,
    "tenureMonths": 6,
    "businessVintageMonths": 2,
    "avgMonthlyDigitalTxnVolume": 4500,
    "pastOnTimeRepaymentRatio": 0.35,
}

EXTREME_ANOMALY_PAYLOAD = {
    "monthlyIncome": 12000,
    "monthlyExpenses": 15000,
    "existingDebtObligations": 12000,
    "requestedAmount": 480000,
    "tenureMonths": 3,
    "businessVintageMonths": 0,
    "avgMonthlyDigitalTxnVolume": 0,
    "pastOnTimeRepaymentRatio": 0.10,
}


def test_health_and_model_info() -> None:
    health_res = client.get("/health")
    assert health_res.status_code == 200
    health_data = health_res.json()
    assert health_data["status"] == "ok"
    assert health_data["ok"] is True
    assert health_data["service"] == "mitraloan-ml"
    assert health_data["modelLoaded"] is True

    info_res = client.get("/model-info")
    assert info_res.status_code == 200
    info = info_res.json()
    assert info["modelName"] == "MitraLoan-FairCredit-LR-IF"
    assert info["modelVersion"] == "1.0.0"
    assert info["featureNames"] == BASE_FEATURE_NAMES
    assert len(info["featureNames"]) == 8
    for attr in ("age", "gender", "caste", "religion", "region", "aadhaar", "pan"):
        assert attr in info["protectedAttributesExcluded"]
    assert info["datasetSize"] == 2500
    assert "rocAuc" in info["cvMetrics"]
    assert "weightedF1" in info["cvMetrics"]
    assert "brierScore" in info["cvMetrics"]
    assert len(info["knownLimitations"]) >= 2


def test_artifacts_and_fair_dataset_schema() -> None:
    assert CREDIT_MODEL_PATH.exists()
    assert ANOMALY_MODEL_PATH.exists()
    assert MODEL_META_PATH.exists()
    if DATASET_PATH.exists():
        df = pd.read_csv(DATASET_PATH)
        assert len(df) == 2500
        forbidden = {"age", "gender", "caste", "religion", "region", "name", "aadhaar", "pan", "pinCode"}
        assert forbidden.isdisjoint(set(df.columns))
        default_rate = float(df["default_label"].mean())
        assert 0.10 <= default_rate <= 0.22


def test_predict_low_vs_high_risk_separation() -> None:
    low_res = client.post("/predict", json=LOW_RISK_PAYLOAD)
    high_res = client.post("/predict", json=HIGH_RISK_PAYLOAD)
    assert low_res.status_code == 200
    assert high_res.status_code == 200

    low = low_res.json()
    high = high_res.json()

    assert low["riskTier"] == "LOW"
    assert low["pdScore"] < 0.22
    assert 300 <= low["creditScore"] <= 900
    assert low["anomalyFlag"] is False
    assert low["anomalyStatus"] == "NORMAL"

    assert high["riskTier"] in {"HIGH", "CRITICAL"}
    assert high["pdScore"] >= 0.48
    assert 300 <= high["creditScore"] <= 900
    assert high["pdScore"] > low["pdScore"]
    assert high["creditScore"] < low["creditScore"]


def test_anomaly_detection_flags_extreme_outliers() -> None:
    res = client.post("/predict", json=EXTREME_ANOMALY_PAYLOAD)
    assert res.status_code == 200
    data = res.json()
    assert data["anomalyFlag"] is True
    assert data["anomalyStatus"] == "ANOMALY_REVIEW"
    assert data["anomalyScore"] < 0.0
    assert "ANOMALY_REVIEW" in data["explanationSummary"]


def test_exact_additive_explainability_and_bounds() -> None:
    res = client.post("/predict", json=LOW_RISK_PAYLOAD)
    assert res.status_code == 200
    data = res.json()

    assert len(data["topDrivers"]) == 5
    assert len(data["featureContributions"]) == 10
    assert data["modelVersion"] == "1.0.0"

    # Verify exact additive log-odds: intercept + sum(c_i) == logit and sigmoid(logit) == pdScore
    total_impact = sum(item["impact"] for item in data["featureContributions"])
    reconstructed_logit = data["intercept"] + total_impact
    assert math.isclose(reconstructed_logit, data["logit"], abs_tol=1e-4)

    reconstructed_pd = 1.0 / (1.0 + math.exp(-reconstructed_logit))
    assert math.isclose(reconstructed_pd, data["pdScore"], abs_tol=5e-4)

    # Verify exact additive credit-score point decomposition
    total_points = sum(item["impactPoints"] for item in data["featureContributions"])
    expected_raw_score = 900.0 - 600.0 * reconstructed_pd
    assert math.isclose(data["baseCreditScore"] + total_points, expected_raw_score, abs_tol=0.5)

    for driver in data["featureContributions"]:
        if driver["impact"] > 0:
            assert driver["direction"] == "INCREASES_RISK"
            assert driver["impactDirection"] == "NEGATIVE"
            assert driver["impactPoints"] <= 0
        else:
            assert driver["direction"] == "DECREASES_RISK"
            assert driver["impactDirection"] == "POSITIVE"
            assert driver["impactPoints"] >= 0

    # Score bounds across ultra-safe and ultra-risky extremes
    ultra_safe = client.post(
        "/predict",
        json={
            "monthlyIncome": 500000,
            "monthlyExpenses": 50000,
            "existingDebtObligations": 0,
            "requestedAmount": 10000,
            "tenureMonths": 12,
            "businessVintageMonths": 120,
            "avgMonthlyDigitalTxnVolume": 450000,
            "pastOnTimeRepaymentRatio": 1.0,
        },
    ).json()
    ultra_risky = client.post("/predict", json=EXTREME_ANOMALY_PAYLOAD).json()

    assert 300 <= ultra_safe["creditScore"] <= 900
    assert 300 <= ultra_risky["creditScore"] <= 900
    assert 0.0 <= ultra_safe["pdScore"] <= 1.0
    assert 0.0 <= ultra_risky["pdScore"] <= 1.0


def test_rejects_protected_attributes_and_accepts_snake_case() -> None:
    leaky_payload = {**LOW_RISK_PAYLOAD, "gender": "female", "caste": "general", "age": 34}
    leaky_res = client.post("/predict", json=leaky_payload)
    assert leaky_res.status_code == 422

    snake_payload = {
        "monthly_income": 120000,
        "monthly_expenses": 40000,
        "existing_debt_obligations": 5000,
        "requested_amount": 80000,
        "tenure_months": 12,
        "business_vintage_months": 60,
        "avg_monthly_digital_txn_volume": 95000,
        "past_on_time_repayment_ratio": 0.98,
    }
    camel_res = client.post("/predict", json=LOW_RISK_PAYLOAD)
    snake_res = client.post("/predict", json=snake_payload)
    assert snake_res.status_code == 200
    assert snake_res.json()["pdScore"] == camel_res.json()["pdScore"]
    assert snake_res.json()["creditScore"] == camel_res.json()["creditScore"]
