"""Training pipeline for MitraLoan fair credit risk (LogisticRegression) and anomaly (IsolationForest) models."""

from __future__ import annotations

from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import IsolationForest
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import brier_score_loss, f1_score, roc_auc_score
from sklearn.model_selection import StratifiedKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.features import (
    ANOMALY_MODEL_PATH,
    ARTIFACTS_DIR,
    BASE_FEATURE_NAMES,
    CREDIT_MODEL_PATH,
    DATASET_PATH,
    DERIVED_FEATURE_NAMES,
    KNOWN_LIMITATIONS,
    MODEL_FEATURE_NAMES,
    MODEL_META_PATH,
    MODEL_NAME,
    MODEL_VERSION,
    PROTECTED_ATTRIBUTES_EXCLUDED,
    add_derived_features,
)
from app.generate_dataset import generate_synthetic_dataset


def build_credit_pipeline() -> Pipeline:
    """Create the calibrated linear-logit risk scoring pipeline."""
    return Pipeline(
        [
            ("scaler", StandardScaler()),
            ("clf", LogisticRegression(C=1.0, max_iter=1000, random_state=42)),
        ]
    )


def build_anomaly_pipeline() -> Pipeline:
    """Create the statistical outlier detection pipeline."""
    return Pipeline(
        [
            ("scaler", StandardScaler()),
            ("iso", IsolationForest(contamination=0.05, random_state=42)),
        ]
    )


def evaluate_stratified_cv(X: np.ndarray, y: np.ndarray, n_splits: int = 5) -> dict[str, Any]:
    """Run 5-fold Stratified CV and return ROC-AUC, Weighted F1, and Brier Score statistics."""
    skf = StratifiedKFold(n_splits=n_splits, shuffle=True, random_state=42)
    roc_aucs: list[float] = []
    weighted_f1s: list[float] = []
    brier_scores: list[float] = []

    for train_idx, val_idx in skf.split(X, y):
        fold_pipe = build_credit_pipeline()
        fold_pipe.fit(X[train_idx], y[train_idx])
        probs = fold_pipe.predict_proba(X[val_idx])[:, 1]
        preds = (probs >= 0.5).astype(int)

        roc_aucs.append(float(roc_auc_score(y[val_idx], probs)))
        weighted_f1s.append(float(f1_score(y[val_idx], preds, average="weighted")))
        brier_scores.append(float(brier_score_loss(y[val_idx], probs)))

    return {
        "nSplits": n_splits,
        "rocAuc": round(float(np.mean(roc_aucs)), 4),
        "rocAucStd": round(float(np.std(roc_aucs)), 4),
        "weightedF1": round(float(np.mean(weighted_f1s)), 4),
        "weightedF1Std": round(float(np.std(weighted_f1s)), 4),
        "brierScore": round(float(np.mean(brier_scores)), 4),
        "brierScoreStd": round(float(np.std(brier_scores)), 4),
    }


def train_and_save(
    dataset_path: Path = DATASET_PATH,
    artifacts_dir: Path = ARTIFACTS_DIR,
) -> dict[str, Any]:
    """Load synthetic dataset, evaluate CV metrics, fit final models, and persist artifacts."""
    if not dataset_path.exists():
        generate_synthetic_dataset(output_path=dataset_path)

    df = pd.read_csv(dataset_path)
    df = add_derived_features(df)

    X = df[MODEL_FEATURE_NAMES].to_numpy(dtype=float)
    y = df["default_label"].to_numpy(dtype=int)

    cv_metrics = evaluate_stratified_cv(X, y, n_splits=5)

    credit_model = build_credit_pipeline()
    credit_model.fit(X, y)

    anomaly_model = build_anomaly_pipeline()
    anomaly_model.fit(X)

    artifacts_dir.mkdir(parents=True, exist_ok=True)
    credit_path = artifacts_dir / CREDIT_MODEL_PATH.name
    anomaly_path = artifacts_dir / ANOMALY_MODEL_PATH.name
    meta_path = artifacts_dir / MODEL_META_PATH.name

    joblib.dump(credit_model, credit_path)
    joblib.dump(anomaly_model, anomaly_path)

    anomaly_rate = (
        round(float(df["is_synthetic_anomaly"].mean()), 4)
        if "is_synthetic_anomaly" in df.columns
        else 0.05
    )
    meta: dict[str, Any] = {
        "modelName": MODEL_NAME,
        "modelVersion": MODEL_VERSION,
        "protectedAttributesExcluded": PROTECTED_ATTRIBUTES_EXCLUDED,
        "featureNames": BASE_FEATURE_NAMES,
        "derivedFeatures": DERIVED_FEATURE_NAMES,
        "modelFeatureNames": MODEL_FEATURE_NAMES,
        "datasetSize": int(len(df)),
        "defaultRate": round(float(y.mean()), 4),
        "anomalyRate": anomaly_rate,
        "cvMetrics": cv_metrics,
        "thresholds": {
            "lowMaxPd": 0.22,
            "mediumMaxPd": 0.48,
            "highMaxPd": 0.70,
        },
        "knownLimitations": KNOWN_LIMITATIONS,
        "trainedAt": datetime.now(timezone.utc).isoformat(),
    }

    with meta_path.open("w", encoding="utf-8") as fh:
        json.dump(meta, fh, indent=2)

    return meta


if __name__ == "__main__":
    metadata = train_and_save()
    cv = metadata["cvMetrics"]
    print(
        f"Trained {metadata['modelName']} v{metadata['modelVersion']} on {metadata['datasetSize']} rows "
        f"(defaultRate={metadata['defaultRate']:.4f})"
    )
    print(
        f"5-fold Stratified CV -> ROC-AUC: {cv['rocAuc']:.4f} ± {cv['rocAucStd']:.4f} | "
        f"Weighted F1: {cv['weightedF1']:.4f} ± {cv['weightedF1Std']:.4f} | "
        f"Brier Score: {cv['brierScore']:.4f} ± {cv['brierScoreStd']:.4f}"
    )
    print(f"Artifacts saved to {ARTIFACTS_DIR}")
