# MitraLoan Architecture & Security Model

## 1. System Architecture

MitraLoan is a **100% local-first, Wi-Fi proof** monorepo combining React 18, an Express/TypeScript API with `sql.js` (WASM SQLite), a Python FastAPI ML risk engine, a dual-mode IPFS client (Kubo + CIDv1 local blockstore), and a Hardhat EVM ledger.

```mermaid
flowchart TB
    Web["Web UI (Vite + React 18 + Tailwind)\nhttp://127.0.0.1:5173"]
    API["API & Identity Gateway (Express + TS)\nhttp://127.0.0.1:4000"]
    ML["ML Risk Service (FastAPI + scikit-learn)\nhttp://127.0.0.1:8001"]
    Chain["Hardhat Local EVM Node\nhttp://127.0.0.1:8545\nMitraLoanRegistry.sol"]
    SQLite[("sql.js WASM SQLite\n./data/mitraloan.db")]
    Kubo["Local Kubo IPFS Node\nhttp://127.0.0.1:5001"]
    Blockstore[("CIDv1 Local Blockstore Fallback\n./data/ipfs_blocks/")]

    Web -- "REST + Bearer Token" --> API
    API -- "POST /predict (8 numeric features)" --> ML
    API -- "ethers.js v6 JSON-RPC" --> Chain
    API -- "Off-chain state & tamper backups" --> SQLite
    API -- "Primary IPFS add/cat" --> Kubo
    API -. "Automatic CIDv1 fallback" .-> Blockstore
```

---

## 2. Seven-Step Lending & Audit Flow

```mermaid
sequenceDiagram
    autonumber
    participant B as Borrower (:5173)
    participant A as API Gateway (:4000)
    participant ML as ML Service (:8001)
    participant IPFS as IPFS / CIDv1 Store
    participant EVM as Hardhat EVM (:8545)
    participant L as Lender / Auditor

    B->>A: POST /api/auth/request-otp & verify-otp (9000000001)
    A->>EVM: registerParticipant(evmAddress, role) [#4..#19 for new users]
    B->>A: POST /api/identity/verify-kyc (DEMO-PAN-1001)
    A-->>B: Ed25519 VerifiableCredential (did:mitraloan:...)
    B->>A: POST /api/loans (8 non-protected numeric features)
    A->>ML: POST /predict -> pdScore, creditScore, riskTier, topDrivers
    A->>EVM: submitApplication(appHash) + anchorEventHash(RISK_ASSESSED)
    B->>A: POST /api/loans/:id/documents (supporting proof)
    A->>IPFS: Store bytes (Kubo primary / CIDv1 local blockstore)
    L->>A: POST /api/loans/:id/decision (APPROVE) & /disburse
    A->>EVM: approveLoan + disburseLoan (reverts parsed via parseError)
    B->>A: POST /api/loans/:id/repay
    A->>EVM: repayLoan(amount)
    L->>A: GET /api/audit/loans/:id/verify -> VERIFIED (or TAMPER_DETECTED)
```

---

## 3. Canonical Hashing Invariant (Event #1)

Event #1 (`APPLICATION_SUBMITTED`) hashes **only immutable application fields**:
- `id`, `borrowerId`, `borrowerDid`, `borrowerEvmAddress`, `productId`, `purpose`, `features` (8 numeric features), `createdAt`.

Mutable lifecycle columns (`status`, `totalRepaid`, `updatedAt`, `disbursedAmount`, `interestAmount`, `totalDue`) are **excluded** from Event #1 canonical hashing so normal state transitions (`SUBMITTED` -> `APPROVED` -> `DISBURSED` -> `REPAID`) remain `VERIFIED`, while off-chain mutation of immutable fields via `simulate-tamper` immediately triggers `TAMPER_DETECTED`.

---

## 4. STRIDE Threat Model Checklist

| Threat Category | Attack Vector | Mitigation Implemented in MitraLoan | Status |
|---|---|---|---|
| **S — Spoofing** | Forged borrower/lender identity or VC | Ed25519 VC signature verification (`POST /api/identity/verify`) + per-user Hardhat EVM address bound via `registerParticipant` | Implemented |
| **T — Tampering** | Silent SQLite mutation of loan terms or documents | Canonical `keccak256` hashes anchored on Hardhat (`MitraLoanRegistry`), SHA-256 byte-verified IPFS downloads, Auditor `verify` endpoint | Implemented |
| **R — Repudiation** | Actor denies submitting, approving, or repaying | Sequential `AuditEvent` log with `actorDid`, `txHash`, `blockNumber`, and immutable EVM event emissions | Implemented |
| **I — Information Disclosure** | Real PAN/Aadhaar PII or protected attributes leaking into DB/ML | Real PAN & Aadhaar regex blocked with `400` in `KycProvider`; ML schema strictly accepts 8 non-protected numeric features | Implemented |
| **D — Denial of Service** | Offline/Wi-Fi failure or missing Kubo daemon | Dual-mode IPFS automatic CIDv1 local blockstore fallback; `sql.js` pure WASM SQLite; local Hardhat & synthetic ML startup | Implemented |
| **E — Elevation of Privilege** | Borrower calling `approveLoan` or disbursing unapproved loan | Solidity `UnauthorizedRole`, `InvalidLoanState`, `OverRepayment` custom errors + API role guards + `simulate-invalid-action` proof | Implemented |
