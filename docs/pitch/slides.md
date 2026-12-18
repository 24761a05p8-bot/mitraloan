# MitraLoan — FinChain Forge 2K26 Pitch Deck & Demo Script

**Team:** MitraLoan (`feat/contracts-chain-vivek`, `feat/ml-service-mohan`, `feat/api-identity-ipfs-lukku`, `feat/web-ui-harshitha`)
**Format:** 5 Slides | 5-Minute Live Demo + Architecture Walkthrough

---

## Slide 1: The Trust & Fairness Gap in MSME Micro-Credit
- **Problem:** Neighborhood MSMEs (kirana stores, tailors, agri-input vendors) lack formal collateral and face opaque underwriting, hidden bias, and fragmented paper records.
- **Hidden Risk:** Legacy lenders rely on black-box scores or unverified off-chain databases where loan terms and supporting documents can be silently altered post-approval.
- **MitraLoan Solution:** A **100% local-first, Wi-Fi proof** smart lending platform combining:
  - **Fair, Explainable ML (`:8001`)** trained strictly on 8 non-protected financial features.
  - **W3C-style Ed25519 Verifiable Credentials + Synthetic eKYC (`:4000`)** with real PII blocking.
  - **Immutable Blockchain Audit Anchoring (`:8545`)** on `MitraLoanRegistry.sol` + **IPFS / CIDv1 document integrity**.

---

## Slide 2: System Architecture & Zero-Trust Verification Loop
- **4-Service Local-First Stack:**
  1. **Web UI (`127.0.0.1:5173`)**: React 18 + Vite + Tailwind role consoles (Borrower, Lender, Auditor, Admin).
  2. **API & Identity Gateway (`127.0.0.1:4000`)**: Express + TypeScript + `sql.js` (WASM SQLite) + Ed25519 VC issuer + Kubo/CIDv1 dual-mode IPFS client.
  3. **ML Risk Service (`127.0.0.1:8001`)**: FastAPI + `scikit-learn` (`StandardScaler + LogisticRegression` & `IsolationForest`).
  4. **Hardhat Local EVM (`127.0.0.1:8545`)**: `MitraLoanRegistry.sol` enforcing role-based state transitions and anchoring canonical SHA-256 hashes.
- **Canonical Invariant:** Event #1 (`APPLICATION_SUBMITTED`) hashes only immutable application terms, keeping lifecycle repayments `VERIFIED` while instantly catching off-chain tampering.

---

## Slide 3: Fair, Explainable AI Underwriting (`apps/ml`)
- **Zero Protected Attributes:** Strictly excludes `age`, `gender`, `caste`, `religion`, `region`, `maritalStatus`, `pinCode`, `name`, `aadhaar`, and `pan` (schema-enforced with HTTP `422` rejection on extra fields).
- **8 Input Features + 2 Domain Ratios:** `monthlyIncome`, `monthlyExpenses`, `existingDebtObligations`, `requestedAmount`, `tenureMonths`, `businessVintageMonths`, `avgMonthlyDigitalTxnVolume`, `pastOnTimeRepaymentRatio` + derived `debt_to_income_ratio` and `loan_to_annual_income`.
- **Transparent Math:**
  - `pdScore` -> `creditScore = round(900 - pd * 600)` (300–900) + `riskTier` (`LOW | MEDIUM | HIGH | CRITICAL`).
  - **Exact Additive Explainability:** Each feature contribution `c_i = w_i * z_i` decomposes log-odds and credit-score `impactPoints` additively (`topDrivers`, top 5).
  - **Anomaly Gate:** `IsolationForest (contamination=0.05)` flags statistical outliers (`ANOMALY_REVIEW`) for human lender review without hard-coded rules.

---

## Slide 4: Blockchain Guardrails & Tamper-Evident Auditability
- **On-Chain Guardrails (`MitraLoanRegistry.sol`):**
  - Borrowers cannot approve their own loans (`UnauthorizedRole`).
  - Lenders cannot disburse unapproved loans (`InvalidLoanState`).
  - Repayments cannot exceed total due (`OverRepayment`).
  - Live `POST /simulate-invalid-action` executes a real EVM transaction, decodes Solidity custom errors, and returns `409 Conflict` with the revert proof.
- **Tamper-Proofing Proof:**
  - Off-chain SQLite mutation (`simulate-tamper`) breaks the canonical SHA-256 match against the on-chain anchor -> Auditor console immediately flags `TAMPER_DETECTED`.
  - IPFS document downloads verify `sha256(bytes) === document.sha256` before streaming.

---

## Slide 5: Reproducible Evidence, Limitations & Roadmap
- **Verified Engineering Proofs:**
  - Deterministic dataset (`seed=42`, 2,500 rows) + 5-fold Stratified CV (`ROC-AUC`, `Weighted F1`, `Brier Score`) + full `pytest` suite.
  - Hardhat custom-error revert proofs, IPFS byte-integrity download headers, and `.agent/verify.ps1` monorepo checks.
- **Honest Limitations:** Trained on synthetic MSME cashflow data for hackathon demonstration only; not calibrated for real bureau underwriting.
- **Next Steps:** Pilot federated/anonymized FPO repayment telemetry, zero-knowledge income-bracket proofs, and RBI Account Aggregator integration.

---

## 5-Minute Live Demo Talking Points (Team Run-of-Show)

| Time | Speaker / Role | Demo Action & Key Talking Point |
|---|---|---|
| **0:00 – 0:50** | **Lead / Identity (Lukku)** | Open `:5173`, log in as Borrower `9000000001` (OTP `123456`). Show real PAN/Aadhaar blocked (`400 REAL_PII_BLOCKED`), then verify synthetic `DEMO-PAN-1001` to mint an Ed25519 Verifiable Credential bound to Hardhat `#0`. |
| **0:50 – 1:50** | **AI/ML Engineer (Mohan)** | Submit a Kirana working-capital loan with the 8 numeric features. Point out `pdScore`, `creditScore`, `riskTier`, exact additive `topDrivers` (`impactPoints`), and show `/model-info` proving zero protected attributes + anomaly flag behavior on extreme DTI. |
| **1:50 – 2:50** | **Contracts Engineer (Vivek)** | Switch to Lender (`9000000002`), upload/verify IPFS proof (`X-Content-SHA256`), then click **Simulate Invalid Action** (`DISBURSE_UNAPPROVED` / `BORROWER_APPROVE`) to show a real Solidity custom-error revert decoded into HTTP `409`. Approve, disburse, and record partial repayment. |
| **2:50 – 4:00** | **Frontend & Auditor (Harshitha)** | Open Auditor console -> click **Verify** (`VERIFIED`). Click **Simulate Tamper** to mutate SQLite off-chain -> re-verify (`TAMPER_DETECTED` mismatch highlighted). Click **Restore** -> `VERIFIED`. |
| **4:00 – 5:00** | **All / Q&A** | Summarize `.agent/verify.ps1` pass results, model card transparency (`docs/model-card.md`), and local-first resilience (WASM SQLite + CIDv1 fallback + deterministic ML). |
