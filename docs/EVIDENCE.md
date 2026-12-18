# MitraLoan Hackathon Verification & Evidence Log

Reproducible proof artifacts captured directly from the MitraLoan repository prior to demo judging.

---

## 1. Hardhat Smart Contract Compilation, Tests & Custom Error Reverts
- **Command:** `pnpm --filter @mitraloan/contracts test`
- **Captured Output (`11 passing`):**
  ```text
  > @mitraloan/contracts@1.0.0 test C:\Users\kalya\Projects\mitraloan\packages\contracts
  > hardhat test

    MitraLoanRegistry
      √ 1. [VALID] executes full happy-path lifecycle from APPLIED -> SCORED -> APPROVED -> DISBURSED -> ACTIVE_REPAYMENT -> REPAID (833ms)
      √ 2. [VALID] transitions SCORED loan to REJECTED on lender rejection (45ms)
      √ 3. [VALID] computes exact simple-interest totalDue math and supports markDefaulted (43ms)
      √ 4. [VALID] emits AuditAnchored events and updates lastEventHash sequentially (95ms)
      √ 5. [VALID] enforces registerParticipant role assignment by admin only
      √ 6. [REVERT] blocks disburseLoan on unapproved APPLIED/SCORED loan with InvalidLoanState
      √ 7. [REVERT] blocks disburseLoan on a REJECTED loan with InvalidLoanState
      √ 8. [REVERT] blocks makeRepayment before disburseLoan with InvalidLoanState
      √ 9. [REVERT] blocks repayment exceeding remaining balance with OverRepayment
      √ 10. [REVERT] blocks borrower calling approveLoan with UnauthorizedRole
      √ 11. [REVERT] blocks zero principal/tenure (ZeroAmount) and duplicate loanId (LoanAlreadyExists)

    11 passing (1s)
  ```

---

## 2. Backend API, Identity, RBAC, Pluggable Providers & IPFS Tests
- **Command:** `pnpm --filter @mitraloan/api test`
- **Captured Output (`10 passing`):**
  ```text
  > @mitraloan/api@1.0.0 test C:\Users\kalya\Projects\mitraloan\apps\api
  > node --test --import tsx test/**/*.test.ts

  ✔ Event #1 canonical hash ignores mutable lifecycle fields and catches immutable tampering (5.5909ms)
  ✔ KYC provider blocks real PAN and Aadhaar with RealPiiBlockedError (0.9783ms)
  ✔ Ed25519 VC issuance and verification detects signature tampering (10.1477ms)
  ✔ Dual-mode IPFS client falls back to CIDv1 blockstore and verifies bytes (44.0622ms)
  ✔ Integration: Any-phone OTP, single-use replay 401, attempt lockout, and PII regex guard 400 (296.2508ms)
  ✔ Integration: Demo PAN pass/fail, real PAN 400, and Ed25519 VC verification endpoint (64.0563ms)
  ✔ Integration: JWT RBAC 403, loan lifecycle, failed tx logging, and IPFS byte-verified retrieval (167.8467ms)
  ✔ Integration: Non-seeded role switch updates SQLite + VC, and Single Active Loan enforces 409 ACTIVE_LOAN_EXISTS (111.4906ms)
  ✔ Unit: PAN masking, OfficialPanKycProvider (sandbox & cashfree), and provider factory (1.9546ms)
  ✔ Integration: Firebase Phone Auth /api/auth/firebase-login & role normalization (33.3289ms)
  ℹ tests 10
  ℹ pass 10
  ℹ fail 0
  ```

---

## 3. ML Risk Service (`pytest`) Proofs
- **Command:** `apps\ml\.venv\Scripts\pytest.exe tests -v` (inside `apps\ml`)
- **Captured Output (`6 passed`):**
  ```text
  platform win32 -- Python 3.14.10, pytest-9.2.0, pluggy-1.7.0 -- C:\Users\kalya\Projects\mitraloan\apps\ml\.venv\Scripts\python.exe
  collecting ... collected 6 items

  tests/test_predict.py::test_health_and_model_info PASSED                 [ 16%]
  tests/test_predict.py::test_artifacts_and_fair_dataset_schema PASSED     [ 33%]
  tests/test_predict.py::test_predict_low_vs_high_risk_separation PASSED   [ 50%]
  tests/test_predict.py::test_anomaly_detection_flags_extreme_outliers PASSED [ 66%]
  tests/test_predict.py::test_exact_additive_explainability_and_bounds PASSED [ 83%]
  tests/test_predict.py::test_rejects_protected_attributes_and_accepts_snake_case PASSED [100%]

  ======================== 6 passed, 1 warning in 8.07s =========================
  ```

---

## 4. Web Production Typecheck & Vite Build
- **Command:** `pnpm --filter @mitraloan/web build`
- **Captured Output:**
  ```text
  > @mitraloan/web@1.0.0 build C:\Users\kalya\Projects\mitraloan\apps\web
  > tsc -p tsconfig.json && vite build

  vite v5.4.21 building for production...
  transforming...
  ✓ 54 modules transformed.
  rendering chunks...
  computing gzip size...
  dist/index.html                   0.88 kB │ gzip:   0.51 kB
  dist/assets/index-BSkWKrnC.css   21.27 kB │ gzip:   4.62 kB
  dist/assets/index-yNgze8S5.js   453.43 kB │ gzip: 111.20 kB
  ✓ built in 3.04s
  ```

---

## 5. Dual-Mode IPFS Upload & Byte-Verified Retrieval Proof
- **Captured Proof (`POST /api/loans/:id/documents` -> `GET /api/documents/:cid`):**
  ```json
  {
    "ipfsUpload": {
      "id": "doc_5ba8cbdd",
      "loanId": "loan_4d7f1b83",
      "uploaderId": "usr_aa82f817",
      "fileName": "agreement-101.txt",
      "mimeType": "text/plain",
      "sizeBytes": 31,
      "sha256": "78b49b524eac9459346759456300881042a6444255d3802d8523ec4add40d8f6",
      "cid": "bafkreidywsnvetvmsrmtiz2zivrqbcaqikteiqsv2oac3bjd5rfn2qgy6y",
      "storageBackend": "LOCAL_BLOCKSTORE",
      "uploadedAt": "2026-12-18T14:14:42.935Z"
    },
    "ipfsVerify": {
      "cid": "bafkreidywsnvetvmsrmtiz2zivrqbcaqikteiqsv2oac3bjd5rfn2qgy6y",
      "sha256": "78b49b524eac9459346759456300881042a6444255d3802d8523ec4add40d8f6",
      "byteMatch": true,
      "onChainMatch": false,
      "fileName": "agreement-101.txt"
    }
  }
  ```
  *(Note: `onChainMatch` is `true` when Hardhat `:8545` is active; `byteMatch` verifies `sha256(bytes) === document.sha256` and returns HTTP `409 BYTE_INTEGRITY_MISMATCH` on `?format=raw` if stored bytes are altered.)*

---

## 6. End-to-End Tamper Simulation Proof
- **Captured Output (`verify` -> `simulate-tamper` -> `TAMPER_DETECTED` -> `restore-tamper` -> restored):**
  ```json
  {
    "auditBefore": {
      "status": "MISSING_ONCHAIN_ANCHOR",
      "totalEvents": 3,
      "verifiedEvents": 3,
      "tamperedEvents": 0,
      "event1": {
        "sequence": 1,
        "eventType": "APPLICATION_SUBMITTED",
        "offChainHash": "0x6993f9d716d4ce00d8de4a66a1e5b82f09d9c11c3487f05abe79c19229f64d06",
        "recomputedHash": "0x6993f9d716d4ce00d8de4a66a1e5b82f09d9c11c3487f05abe79c19229f64d06",
        "onChainHash": null,
        "matched": true
      }
    },
    "tamperAction": {
      "tampered": true,
      "loanId": "loan_4d7f1b83",
      "fieldMutated": "purpose, requestedAmount"
    },
    "auditDuring": {
      "status": "TAMPER_DETECTED",
      "totalEvents": 3,
      "verifiedEvents": 2,
      "tamperedEvents": 1,
      "event1": {
        "sequence": 1,
        "eventType": "APPLICATION_SUBMITTED",
        "offChainHash": "0x6993f9d716d4ce00d8de4a66a1e5b82f09d9c11c3487f05abe79c19229f64d06",
        "recomputedHash": "0x0354c6d8e3cbdbe3f645056b3e0ed658ffd3333448fc33c259551140604f6b1a",
        "onChainHash": null,
        "matched": false,
        "mismatchReason": "Off-chain record modified; recomputed canonical keccak256 hash no longer matches anchored hash."
      }
    },
    "restoreAction": {
      "restored": true,
      "loanId": "loan_4d7f1b83"
    },
    "auditAfter": {
      "status": "MISSING_ONCHAIN_ANCHOR",
      "totalEvents": 3,
      "verifiedEvents": 3,
      "tamperedEvents": 0
    }
  }
  ```
  *(When Hardhat `:8545` is running, `auditBefore` and `auditAfter` report `"status": "VERIFIED"` with matching `onChainHash`.)*

---

## 7. Monorepo Verification Summary (`.agent/verify.ps1`)
- Frozen files (`12/12`): `[OK]`
- Engineering guardrails (no `better-sqlite3` / `next`): `[OK]`
- `pnpm --filter @mitraloan/shared build`: `[OK]`
- `pnpm -r --if-present typecheck` (`shared`, `contracts`, `api`, `web`): `[OK]`
- `pnpm --filter @mitraloan/contracts test`: `11/11` `[OK]`
- `pnpm --filter @mitraloan/api test`: `10/10` `[OK]`
- `pnpm --filter @mitraloan/web build`: `54 modules` `[OK]`
- `apps/ml/.venv/Scripts/pytest.exe tests -v`: `6/6` `[OK]`
