# MitraLoan Hackathon Verification & Evidence Log

Use this template to record reproducible proof artifacts prior to demo judging.

## 1. Hardhat Smart Contract Compilation, Tests & Custom Error Reverts
- **Command**: `pnpm --filter @mitraloan/contracts test`
- **Expected**:
  - `MitraLoanRegistry.sol` compiles cleanly (`0.8.24`)
  - `registerParticipant` assigns roles cleanly
  - `BORROWER_APPROVE` reverts with `UnauthorizedRole`
  - `DISBURSE_UNAPPROVED` reverts with `InvalidLoanState`
  - `OVER_REPAY` reverts with `OverRepayment`
- **Captured Output**:
  ```text
  [Paste Hardhat test output & parsed revert 409 JSON here]
  ```

## 2. ML Risk Service (`pytest`) Proofs
- **Command**: `pytest` (inside `apps/ml`)
- **Expected**:
  - `/health` returns `200 OK`
  - `/model-info` lists the 8 non-protected numeric features
  - `/predict` returns `pdScore`, `creditScore`, `riskTier`, `anomalyFlag`, `topDrivers`, `explanationSummary`
- **Captured Output**:
  ```text
  [Paste pytest output here]
  ```

## 3. Dual-Mode IPFS Upload & Byte-Verified Download Proof
- **Steps**:
  1. Upload sample PDF/TXT via `POST /api/loans/:id/documents`
  2. Record `cid`, `sha256`, and `storageBackend` (`KUBO` or `LOCAL_BLOCKSTORE`)
  3. Download via `GET /api/loans/:id/documents/:docId/download` and confirm `X-Content-SHA256` matches
- **Captured Evidence**:
  ```text
  [Paste upload JSON & download SHA-256 verification here]
  ```

## 4. End-to-End Tamper Simulation Proof
- **Steps**:
  1. `GET /api/audit/loans/:id/verify` -> `"status": "VERIFIED"`
  2. `POST /api/audit/loans/:id/simulate-tamper` -> mutates immutable off-chain field
  3. `GET /api/audit/loans/:id/verify` -> `"status": "TAMPER_DETECTED"`
  4. `POST /api/audit/loans/:id/restore-tamper`
  5. `GET /api/audit/loans/:id/verify` -> `"status": "VERIFIED"`
- **Captured Output**:
  ```text
  [Paste VerificationReport JSON before, during, and after tamper here]
  ```

## 5. Full Monorepo Verification (`.agent/verify.ps1`)
- **Command**: `pwsh -File .agent/verify.ps1` (or `powershell -ExecutionPolicy Bypass -File .agent/verify.ps1`)
- **Captured Output**:
  ```text
  [Paste .agent/verify.ps1 pass summary here]
  ```
