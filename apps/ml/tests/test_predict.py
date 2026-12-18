from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_model_info() -> None:
    health_res = client.get("/health")
    assert health_res.status_code == 200
    assert health_res.json()["status"] == "ok"

    info_res = client.get("/model-info")
    assert info_res.status_code == 200
    info = info_res.json()
    assert len(info["featureNames"]) == 8
    assert "age" in info["protectedAttributesExcluded"]


def test_predict_returns_calibrated_risk() -> None:
    res = client.post(
        "/predict",
        json={
            "monthlyIncome": 85000,
            "monthlyExpenses": 32000,
            "existingDebtObligations": 5000,
            "requestedAmount": 120000,
            "tenureMonths": 12,
            "businessVintageMonths": 48,
            "avgMonthlyDigitalTxnVolume": 64000,
            "pastOnTimeRepaymentRatio": 0.96,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert 0.0 <= data["pdScore"] <= 1.0
    assert 300 <= data["creditScore"] <= 900
    assert data["riskTier"] in {"LOW", "MEDIUM", "HIGH", "CRITICAL"}
    assert isinstance(data["anomalyFlag"], bool)
    assert len(data["topDrivers"]) == 3
    assert data["explanationSummary"]
