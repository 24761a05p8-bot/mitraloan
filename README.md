# MitraLoan (`did:mitraloan:...`)

**AI-Powered Blockchain-Based Smart Lending and Financial Trust Platform** — FinChain Forge 2K26 Hackathon Monorepo.

MitraLoan addresses opaque micro-credit underwriting, slow manual verification, and silent off-chain record tampering for kirana stores, students, self-employed workers, and micro-enterprises using **5 integrated technologies**: **Ed25519 Verifiable Credentials**, **Explainable ML Credit & Anomaly Scoring**, **Solidity Smart-Contract Lifecycle Guardrails**, **Tamper-Evident Blockchain Hash Anchoring**, and **Dual-Mode IPFS CIDv1 Document Storage** — 100% **local-first**, **Windows-safe**, and **Wi-Fi proof**.

---

## Tech Stack

| Layer | Technology | Port |
|---|---|---|
| **Shared Contract** | `@mitraloan/shared` (strict TypeScript interfaces & canonical serializer) | — |
| **Blockchain** | Hardhat Local EVM + Solidity `0.8.24` (`MitraLoanRegistry.sol`) | `:8545` |
| **ML Risk Engine** | Python FastAPI + `scikit-learn` (`LogisticRegression` + `IsolationForest`, 8 non-protected numeric features) | `:8001` |
| **API / Identity / IPFS** | Node.js + Express + TypeScript + `sql.js` (WASM SQLite) + Ed25519 VC + Dual-mode IPFS (`Kubo` primary / `multiformats` CIDv1 blockstore fallback) | `:4000` |
| **Web Frontend** | Vite + React 18 + TypeScript + Tailwind CSS (Official MitraLoan Brand System) | `:5173` |

---

## Prerequisites (Windows)

- **Node.js** >= 20 LTS
- **pnpm** >= 9 (`npm install -g pnpm@9.15.0`)
- **Python** >= 3.11 (with `pip` / `venv` or `uv`)
- **Git** >= 2.40
- *(Optional)* Local **IPFS Kubo** daemon on `:5001` — if absent, MitraLoan automatically falls back to a `multiformats` CIDv1 local blockstore in `./data/ipfs_blocks/`.

---

## Quick Setup & Run (Windows PowerShell)

```powershell
# 1. Install workspace JS/TS dependencies & build shared types
pnpm install
pnpm --filter @mitraloan/shared build

# 2. Setup Python ML environment
cd apps\ml
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd ..\..

# 3. Start all 4 local services (Hardhat :8545, ML :8001, API :4000, Web :5173)
.\scripts\dev-up.ps1

# 4. Seed demo users, 3 loan products, and 2 sample loans
pnpm seed

# 5. Run monorepo verification
powershell -ExecutionPolicy Bypass -File .agent\verify.ps1
```

### Optional Live OTP & PAN Verification (`.env` Providers)
By default, MitraLoan runs 100% locally (`OTP_PROVIDER=local`, `KYC_PROVIDER=local`) with zero external keys required. To enable real SMS/Firebase OTP or official PAN verification without changing application code:

1. **Backend (`apps/api/.env` or root `.env` — gitignored):**
   ```env
   # OTP Delivery: local | twilio | firebase
   OTP_PROVIDER=local
   TWILIO_ACCOUNT_SID=
   TWILIO_AUTH_TOKEN=
   TWILIO_FROM=
   FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service-account.json

   # PAN Verification / eKYC: local | sandbox | cashfree
   KYC_PROVIDER=local
   KYC_API_BASE_URL=
   KYC_API_KEY=
   KYC_API_SECRET=
   ```
   - **Twilio SMS (`OTP_PROVIDER=twilio`):** Sends 6-digit OTPs to `+91<phone>` via Twilio REST API and gracefully falls back to `SimulatedSmsProvider` if offline.
   - **Firebase Phone Auth:** Place your gitignored Firebase Admin JSON at `apps/api/firebase-service-account.json` (or `FIREBASE_SERVICE_ACCOUNT_PATH`). `POST /api/auth/firebase-login` verifies the Firebase ID token via `firebase-admin`.
   - **Official PAN (`KYC_PROVIDER=sandbox|cashfree`):** Calls Sandbox.co.in (`POST /kyc/pan/verify`) or Cashfree Verification (`POST /verification/pan`), validates format + name match, and stores **only masked PAN (`XXXXX1234X`)** in SQLite and Ed25519 VCs—never raw plaintext PAN.

2. **Frontend (`apps/web/.env` — gitignored):**
   Copy [apps/web/.env.example](apps/web/.env.example) and set `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, and `VITE_FIREBASE_MESSAGING_SENDER_ID` to activate `RecaptchaVerifier` + `signInWithPhoneNumber` in `AuthScreen.tsx`.

### Live SQLite Database Inspection
Inspect persisted off-chain users, loans, risk assessments, and audit events directly:
```powershell
python -m sqlite3 data/mitraloan.db "SELECT id, status, requested_amount, total_repaid FROM loans;"
python -m sqlite3 data/mitraloan.db "SELECT loan_id, sequence, event_type, off_chain_hash FROM audit_events ORDER BY loan_id, sequence;"
```

---

## Seeded Test Credentials (Local Demo)

- **Phone + 6-Digit OTP Flow:** `POST /api/auth/request-otp` displays the live simulated OTP in the top-right `SmsToast` notification banner (`demoOtp`, 5-min TTL, 3-attempt lockout, single-use replay protection). Seeded/demo logins also have a **Judge Quick-Switch** bar on the login screen.
- **Any 10-Digit Synthetic Mobile (`^[6-9]\d{9}$`):** Self-registers onto unused Hardhat accounts `#4..#19` and honors the selected role (`BORROWER`, `LENDER`, `ADMIN`, `AUDITOR`).

| Role | Name | Phone Number | Synthetic PAN Ref | Hardhat Account |
|---|---|---|---|---|
| **BORROWER** | Asha Kirana Store | `9000000001` | `DEMO-PAN-1001` | `#0` |
| **LENDER** | Sahyadri MicroFinance | `9000000002` | `DEMO-PAN-1002` | `#1` |
| **ADMIN** | MitraLoan Ops Admin | `9000000003` | `DEMO-PAN-1003` | `#2` |
| **AUDITOR** | FinChain Audit Node | `9000000004` | `DEMO-PAN-1004` | `#3` |

- **Synthetic eKYC Tokens:** `DEMO-PAN-XXXX` (e.g., `DEMO-PAN-1001`) passes and issues an Ed25519 `VerifiableCredential`; `DEMO-PAN-FAIL` records `FAILED`; **real Indian PAN or Aadhaar formats are strictly rejected with HTTP `400 REAL_PII_BLOCKED`**.

---

## Documentation & Pitch Artifacts

- Architecture & STRIDE Threat Model: [docs/architecture.md](docs/architecture.md)
- Frozen API Contract: [docs/API_CONTRACT.md](docs/API_CONTRACT.md)
- AI/ML Fair Credit Model Card: [docs/model-card.md](docs/model-card.md)
- Reproducible Test & Tamper Evidence: [docs/EVIDENCE.md](docs/EVIDENCE.md)
- 5-Slide Pitch & 5-Minute Demo Script: [docs/pitch/slides.md](docs/pitch/slides.md)

---

## Team & Branch Ownership

- `main`: Frozen shared contract, docs, infra, integration (`Lead`)
- `dev`: Integrated release branch
- `feat/contracts-chain-vivek`: Smart contracts & Hardhat ledger (`Vivek`)
- `feat/ml-service-mohan`: FastAPI risk scoring & explainability (`Mohan`)
- `feat/api-identity-ipfs-lukku`: Express API, Ed25519 VC, `sql.js`, dual-mode IPFS (`Lukku`)
- `feat/web-ui-harshitha`: Vite + React 18 + Tailwind UI (`Harshitha`)

---

## Known Limitations & Fair-Play Synthetic Data Compliance

1. **Synthetic Data Only (Zero Real PII):** Every user profile, phone number, PAN token (`DEMO-PAN-*`), loan application, and training row (`apps/ml/data/synthetic_loans.csv`, 2,500 generated rows) is synthetic. Real Indian PAN and Aadhaar numbers are actively blocked at the API middleware (`piiGuard.ts`) and KYC adapter (`localAdapters.ts`) with `400 REAL_PII_BLOCKED`.
2. **No Real Financial or Bureau Connectivity:** SMS OTP (`SimulatedSmsProvider`), PAN eKYC (`SimulatedKycProvider`), disbursement/repayment rails (`SimulatedPaymentProvider`), and token transfers are local simulations only—zero real banking, UPI, Razorpay, or credit bureau APIs are connected.
3. **AI/ML Decision-Support Only & Protected Attributes Excluded:** The `LogisticRegression` + `IsolationForest` pipeline excludes all protected attributes (`age`, `gender`, `caste`, `religion`, `region`, `maritalStatus`, `pinCode`, `name`, `aadhaar`, `pan`) and rejects payloads containing extra fields with HTTP `422`. Because it is trained on synthetic data with a linear log-odds boundary, outputs are hackathon decision-support indicators only—never autonomous real-world credit decisions.
4. **Local Ephemeral EVM & Single-Node IPFS:** Hardhat (`:8545`, `chainId: 31337`) resets chain state on restart (re-run `.\scripts\dev-up.ps1` + `pnpm seed`), and the dual-mode IPFS client uses local Kubo (`:5001`) or a deterministic `multiformats` CIDv1 blockstore (`./data/ipfs_blocks/`) to guarantee Wi-Fi-proof operation.
5. **Demo Auth Tokens:** Session JWTs and custodial Hardhat signer mappings (`#0..#19`) are tailored for seamless multi-role hackathon evaluation, not production OAuth2/OIDC or non-custodial key custody.
