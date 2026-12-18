# MitraLoan (`did:mitraloan:...`)

**AI-Powered Blockchain-Based Smart Lending and Financial Trust Platform** — FinChain Forge 2K26 Hackathon Monorepo.

100% **local-first**, **Windows-safe**, and **Wi-Fi proof**.

---

## Tech Stack

| Layer | Technology | Port |
|---|---|---|
| **Shared Contract** | `@mitraloan/shared` (strict TypeScript interfaces & canonical serializer) | — |
| **Blockchain** | Hardhat Local EVM + Solidity `0.8.24` (`MitraLoanRegistry.sol`) | `:8545` |
| **ML Risk Engine** | Python FastAPI + `scikit-learn` (8 non-protected numeric features) | `:8001` |
| **API / Identity / IPFS** | Node.js + Express + TypeScript + `sql.js` (WASM SQLite) + Ed25519 VC + Dual-mode IPFS (`Kubo` primary / `multiformats` CIDv1 blockstore fallback) | `:4000` |
| **Web Frontend** | Vite + React 18 + TypeScript + Tailwind CSS + `react-router-dom` | `:5173` |

---

## Prerequisites (Windows)

- **Node.js** >= 20 LTS
- **pnpm** >= 9 (`corepack enable` or `npm install -g pnpm`)
- **Python** >= 3.11 (with `pip` / `venv`)
- **Git** >= 2.40
- *(Optional)* Local **IPFS Kubo** daemon on `:5001` — if absent, MitraLoan automatically falls back to a `multiformats` CIDv1 local blockstore in `./data/ipfs_blocks/`.

---

## Quick Setup & Run

```powershell
# 1. Install workspace JS/TS dependencies
pnpm install

# 2. Setup Python ML environment
cd apps/ml
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd ../..

# 3. Start all 4 local services (Hardhat :8545, ML :8001, API :4000, Web :5173)
powershell -ExecutionPolicy Bypass -File scripts/dev-up.ps1

# 4. Seed demo users, 3 loan products, and 2 sample loans
pnpm seed

# 5. Run monorepo verification
powershell -ExecutionPolicy Bypass -File .agent/verify.ps1
```

---

## Seeded Test Credentials (Local Demo)

All demo numbers accept simulated OTP **`123456`** via `POST /api/auth/request-otp` & `POST /api/auth/verify-otp`.

| Role | Name | Phone Number | Synthetic PAN Ref | Hardhat Account |
|---|---|---|---|---|
| **BORROWER** | Asha Kirana Store | `9000000001` | `DEMO-PAN-1001` | `#0` |
| **LENDER** | Sahyadri MicroFinance | `9000000002` | `DEMO-PAN-1002` | `#1` |
| **ADMIN** | MitraLoan Ops Admin | `9000000003` | `DEMO-PAN-1003` | `#2` |
| **AUDITOR** | FinChain Audit Node | `9000000004` | `DEMO-PAN-1004` | `#3` |

- Any new 10-digit demo number (`^[6-9]\d{9}$`) can self-register and is assigned Hardhat accounts `#4..#19` via `registerParticipant(evmAddress, role)`.
- Synthetic eKYC: `DEMO-PAN-XXXX` passes; `DEMO-PAN-FAIL` fails; **real Indian PAN/Aadhaar formats are rejected with HTTP `400`**.

---

## Team & Branch Ownership

- `main`: Frozen shared contract, docs, infra, integration (`Lead`)
- `dev`: Integration branch
- `feat/contracts-chain-vivek`: Smart contracts & Hardhat ledger (`Vivek`)
- `feat/ml-service-mohan`: FastAPI risk scoring & explainability (`Mohan`)
- `feat/api-identity-ipfs-lukku`: Express API, Ed25519 VC, `sql.js`, dual-mode IPFS (`Lukku`)
- `feat/web-ui-harshitha`: Vite + React 18 + Tailwind UI (`Harshitha`)

---

## Known Limitations

1. **Local Ephemeral EVM**: Hardhat node (`:8545`) resets chain state on restart; re-run `scripts/dev-up.ps1` + `pnpm seed` after full chain restarts.
2. **Simulated External Providers**: SMS OTP (`SmsProvider`), eKYC (`KycProvider`), and disbursement/repayment rails (`PaymentProvider`) use local deterministic adapters for Wi-Fi-proof hackathon execution.
3. **Synthetic ML Training Data**: The baseline `LogisticRegression` + `IsolationForest` pipeline is trained at startup on deterministic synthetic MSME micro-lending samples (zero external weights or real PII).
4. **Demo Auth Tokens**: Bearer tokens are local demo session tokens intended solely for hackathon evaluation, not production OAuth2/OIDC.
