# MitraLoan Frozen API Contract (v1.0)

> **Frozen on `main`** — All services (`apps/api`, `apps/ml`, `apps/web`, `packages/contracts`) MUST adhere strictly to the endpoints, schemas, and status codes below.

- **API Server**: `http://127.0.0.1:4000`
- **ML Scoring Service**: `http://127.0.0.1:8001`
- **Hardhat Local RPC**: `http://127.0.0.1:8545`
- **Frontend (Vite + React 18)**: `http://127.0.0.1:5173`

Authentication uses a Bearer demo session token (`Authorization: Bearer <token>`) returned by `POST /api/auth/verify-otp`.

---

## 1. Health & Auth (`:4000`)

### `GET /api/health`
Returns service readiness and dependency status (`sqlite`, `hardhat`, `ml`, `ipfs`).
- **200 OK**: `{ status: "ok", timestamp: string, services: { sqlite: boolean, hardhat: boolean, ml: boolean, ipfsMode: "KUBO" | "LOCAL_BLOCKSTORE" } }`

### `POST /api/auth/request-otp`
Requests a simulated OTP for **any** 10-digit Indian demo mobile number matching `^[6-9]\d{9}$`.
- **Body**: `{ phoneNumber: string }`
- **200 OK**: `{ sent: true, phoneNumber: string, expiresInSeconds: 300, demoOtp: "123456" }`
- **400 Bad Request**: Invalid phone format (must match `^[6-9]\d{9}$`).

### `POST /api/auth/verify-otp`
Verifies simulated OTP (`123456` in local demo mode) and signs in or registers a user.
- **Body**: `{ phoneNumber: string, otp: string, role?: "BORROWER" | "LENDER" | "ADMIN" | "AUDITOR", name?: string }`
- **Behavior**:
  - Existing user: returns persisted `DemoUser` + session token.
  - New user: assigns the next unused Hardhat account (`#4..#19`), calls `registerParticipant(evmAddress, role)` on `MitraLoanRegistry`, issues an Ed25519 `VerifiableCredential`, persists to `sql.js`, and returns `isNewUser: true`.
- **200 OK**: `{ token: string, user: DemoUser, isNewUser: boolean }`
- **401 Unauthorized**: Invalid or expired OTP.
- **409 Conflict**: No free Hardhat demo accounts (`#4..#19`) remaining.

### `GET /api/auth/me`
- **Headers**: `Authorization: Bearer <token>`
- **200 OK**: `{ user: DemoUser }`

---

## 2. Identity & Verifiable Credentials (`:4000`)

### `POST /api/identity/verify-kyc`
Simulated PAN eKYC using synthetic tokens only.
- **Headers**: `Authorization: Bearer <token>`
- **Body**: `{ syntheticPanRef: string }`
- **Guardrails**:
  - Real Indian PAN (`^[A-Z]{5}[0-9]{4}[A-Z]$`) or Aadhaar (`^\d{12}$` or spaced `^\d{4}\s?\d{4}\s?\d{4}$`) is **blocked with `400 Bad Request`** (`{ error: "REAL_PII_BLOCKED", message: "..." }`).
  - `DEMO-PAN-FAIL` updates `kycStatus = "FAILED"` and returns **200 OK** `{ verified: false, kycStatus: "FAILED", syntheticPanRef, vc: null }`.
  - `^DEMO-PAN-[A-Z0-9]{4,}$` (e.g. `DEMO-PAN-1001`) passes, updates `kycStatus = "VERIFIED"`, issues a signed Ed25519 `VerifiableCredential`, and returns **200 OK** `{ verified: true, kycStatus: "VERIFIED", syntheticPanRef, vc }`.
  - Any other format returns **400 Bad Request**.

### `POST /api/identity/verify`
Cryptographically verifies an Ed25519 `VerifiableCredential` against the platform issuer public key.
- **Body**: `{ vc: VerifiableCredential }`
- **200 OK**: `{ valid: boolean, issuer: string, subjectDid: string, role: UserRole, reason?: string }`

---

## 3. Loan Products, Loans, IPFS & Lifecycle (`:4000`)

### `GET /api/loan-products`
- **200 OK**: `{ products: LoanProduct[] }`

### `GET /api/loans`
- **Query**: `?borrowerId=...&status=...` (optional filters)
- **200 OK**: `{ loans: LoanApplication[] }`

### `POST /api/loans`
Submits a new loan application with the **8 non-protected numeric features** (`monthlyIncome`, `monthlyExpenses`, `existingDebtObligations`, `requestedAmount`, `tenureMonths`, `businessVintageMonths`, `avgMonthlyDigitalTxnVolume`, `pastOnTimeRepaymentRatio`).
- **Headers**: `Authorization: Bearer <token>` (`BORROWER`)
- **Body**: `{ productId: string, purpose: string, features: LoanNumericFeatures }`
- **Behavior**:
  1. Validates `productId` bounds and numeric features.
  2. Computes `applicationHash` (Event #1 `APPLICATION_SUBMITTED` canonical SHA-256 over immutable fields ONLY — excluding `status`, `totalRepaid`, `updatedAt`).
  3. Calls ML service `POST :8001/predict` and stores `RiskAssessment`.
  4. Submits & anchors hashes on Hardhat (`submitApplication`, `anchorEventHash`) and records `AuditEvent`s + `TransactionRecord`s.
- **201 Created**: `{ loan: LoanApplication, riskAssessment: RiskAssessment, auditEvents: AuditEvent[] }`

### `GET /api/loans/:id`
Returns full loan detail including risk assessment, documents, transactions, and audit events.
- **200 OK**: `{ loan: LoanApplication, riskAssessment: RiskAssessment | null, documents: DocumentRecord[], transactions: TransactionRecord[], auditEvents: AuditEvent[] }`

### `POST /api/loans/:id/documents`
Uploads a supporting document (`multipart/form-data` field `file`).
- **Behavior**: Computes SHA-256, stores bytes via dual-mode IPFS client (Kubo `:5001` primary, `multiformats` CIDv1 local blockstore `./data/ipfs_blocks/` fallback), anchors `DOCUMENT_ANCHORED` audit event.
- **201 Created**: `{ document: DocumentRecord, auditEvent: AuditEvent }`

### `GET /api/loans/:id/documents/:docId/download`
Fetches bytes from IPFS/local blockstore, verifies `sha256(bytes) === document.sha256`, and streams file with `X-Content-SHA256` and `X-IPFS-CID` headers.
- **200 OK**: Raw file bytes (`Content-Disposition: attachment; filename="..."`)
- **409 Conflict**: Byte-integrity mismatch detected (`{ error: "BYTE_INTEGRITY_MISMATCH" }`).

### `POST /api/loans/:id/decision`
Lender approves or rejects a `SUBMITTED` / `SCORED` loan.
- **Headers**: `Authorization: Bearer <token>` (`LENDER` or `ADMIN`)
- **Body**: `{ decision: "APPROVE" | "REJECT", reason?: string }`
- **200 OK**: `{ loan: LoanApplication, transaction: TransactionRecord, auditEvent: AuditEvent }`

### `POST /api/loans/:id/disburse`
Lender disburses an `APPROVED` loan on-chain and via `PaymentProvider`.
- **Headers**: `Authorization: Bearer <token>` (`LENDER` or `ADMIN`)
- **200 OK**: `{ loan: LoanApplication, transaction: TransactionRecord, auditEvent: AuditEvent }`

### `POST /api/loans/:id/repay`
Borrower submits a repayment against a `DISBURSED` / `REPAYING` loan.
- **Headers**: `Authorization: Bearer <token>` (`BORROWER`)
- **Body**: `{ amount: number }`
- **200 OK**: `{ loan: LoanApplication, transaction: TransactionRecord, auditEvent: AuditEvent }`
- **400 / 409**: Over-repayment or invalid state.

### `POST /api/loans/:id/simulate-invalid-action`
Demonstrates on-chain smart contract enforcement by submitting a real transaction on Hardhat that intentionally violates Solidity guards.
- **Body**: `{ action: "DISBURSE_UNAPPROVED" | "OVER_REPAY" | "BORROWER_APPROVE" }`
- **Behavior**:
  1. Executes real EVM transaction on Hardhat against `MitraLoanRegistry`.
  2. Catches revert data and decodes Solidity custom error via `contract.interface.parseError(data)`.
  3. Persists a `FAILED` `TransactionRecord` with `errorName` and `errorReason`.
  4. Returns **HTTP `409 Conflict`**:
     ```json
     {
       "reverted": true,
       "errorName": "InvalidLoanState | OverRepayment | UnauthorizedRole",
       "reason": "Human-readable decoded custom error explanation",
       "txRecordId": "..."
     }
     ```

---

## 4. Auditor & Tamper Proofing (`:4000`)

### `GET /api/audit/loans/:id/verify`
Recomputes canonical hashes for every off-chain `AuditEvent` (including Event #1 `APPLICATION_SUBMITTED` immutable payload) and compares against both stored `offChainHash` and Hardhat `onChainHash`.
- **200 OK**: `VerificationReport` (`status`: `"VERIFIED" | "TAMPER_DETECTED" | "MISSING_ONCHAIN_ANCHOR"`)

### `POST /api/audit/loans/:id/simulate-tamper`
Demo-only endpoint: snapshots the loan's immutable `purpose` / `requestedAmount` into `tamper_backups` and mutates the off-chain SQLite row without updating the blockchain anchor, causing `GET /api/audit/loans/:id/verify` to report `TAMPER_DETECTED`.
- **200 OK**: `{ tampered: true, loanId: string, fieldMutated: string }`

### `POST /api/audit/loans/:id/restore-tamper`
Restores the original off-chain SQLite field from `tamper_backups` so `GET /api/audit/loans/:id/verify` returns `VERIFIED`.
- **200 OK**: `{ restored: true, loanId: string }`

---

## 5. ML Risk Scoring Service (`:8001`)

### `GET /health`
- **200 OK**: `{ status: "ok", service: "mitraloan-ml", modelLoaded: true }`

### `GET /model-info`
- **200 OK**:
  ```json
  {
    "modelName": "MitraLoan-FairCredit-LR-IF",
    "modelVersion": "1.0.0",
    "protectedAttributesExcluded": ["age", "gender", "caste", "religion", "region"],
    "featureNames": [
      "monthlyIncome",
      "monthlyExpenses",
      "existingDebtObligations",
      "requestedAmount",
      "tenureMonths",
      "businessVintageMonths",
      "avgMonthlyDigitalTxnVolume",
      "pastOnTimeRepaymentRatio"
    ]
  }
  ```

### `POST /predict`
- **Body**: `LoanNumericFeatures` (strictly the 8 non-protected numeric features)
- **200 OK**:
  ```json
  {
    "pdScore": 0.142,
    "creditScore": 768,
    "riskTier": "LOW",
    "anomalyFlag": false,
    "topDrivers": [
      {
        "feature": "pastOnTimeRepaymentRatio",
        "label": "Past On-Time Repayment Ratio",
        "impact": -0.34,
        "direction": "DECREASES_RISK",
        "value": 0.94
      }
    ],
    "explanationSummary": "Strong historical repayment ratio and healthy cashflow surplus support low default risk."
  }
  ```
