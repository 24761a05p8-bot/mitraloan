import { useEffect, useState } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import type { LoanApplication, LoanProduct } from '@mitraloan/shared';
import { apiClient } from './lib/api';

function HomeView() {
  const [health, setHealth] = useState<string>('Checking...');
  const [products, setProducts] = useState<LoanProduct[]>([]);
  const [loans, setLoans] = useState<LoanApplication[]>([]);

  useEffect(() => {
    apiClient
      .health()
      .then((res) => setHealth(JSON.stringify(res.services)))
      .catch(() => setHealth('API offline (:4000)'));

    apiClient.listProducts().then((res) => setProducts(res.products)).catch(() => {});
    apiClient.listLoans().then((res) => setLoans(res.loans)).catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <h2 className="text-xl font-semibold text-emerald-400">
          MitraLoan Monorepo Foundation
        </h2>
        <p className="mt-2 text-sm text-slate-300">
          Local-first AI-Powered Blockchain Smart Lending &amp; Financial Trust Platform.
        </p>
        <div className="mt-4 rounded-lg bg-slate-950 p-3 font-mono text-xs text-slate-300">
          System Health: {health}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="font-medium text-slate-100">
            Loan Products ({products.length})
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-300">
            {products.map((p) => (
              <li key={p.id} className="rounded border border-slate-800 p-2">
                <div className="font-semibold text-slate-100">{p.name}</div>
                <div className="text-xs text-slate-400">
                  ₹{p.minAmount.toLocaleString()} – ₹{p.maxAmount.toLocaleString()} ·{' '}
                  {(p.annualInterestRateBps / 100).toFixed(1)}% APR
                </div>
              </li>
            ))}
            {products.length === 0 && (
              <li className="text-xs text-slate-500">Run `pnpm seed` to load demo products.</li>
            )}
          </ul>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
          <h3 className="font-medium text-slate-100">
            Active Applications ({loans.length})
          </h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-300">
            {loans.map((l) => (
              <li key={l.id} className="rounded border border-slate-800 p-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-emerald-400">{l.id}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs">{l.status}</span>
                </div>
                <div className="mt-1 text-xs text-slate-300">{l.purpose}</div>
                <div className="text-xs text-slate-400">
                  Requested ₹{l.requestedAmount.toLocaleString()} · Repaid ₹
                  {l.totalRepaid.toLocaleString()} / ₹{l.totalDue.toLocaleString()}
                </div>
              </li>
            ))}
            {loans.length === 0 && (
              <li className="text-xs text-slate-500">Run `pnpm seed` to load sample loans.</li>
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}

function RoleStub({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
      <h2 className="text-lg font-semibold text-emerald-400">{title}</h2>
      <p className="mt-2 text-sm text-slate-300">{description}</p>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800 bg-slate-900/80">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
            <Link to="/" className="text-lg font-bold tracking-tight text-emerald-400">
              MitraLoan <span className="text-xs font-normal text-slate-400">did:mitraloan</span>
            </Link>
            <nav className="flex gap-4 text-sm text-slate-300">
              <Link to="/" className="hover:text-emerald-400">Overview</Link>
              <Link to="/login" className="hover:text-emerald-400">Login &amp; eKYC</Link>
              <Link to="/borrower" className="hover:text-emerald-400">Borrower</Link>
              <Link to="/lender" className="hover:text-emerald-400">Lender</Link>
              <Link to="/auditor" className="hover:text-emerald-400">Auditor</Link>
              <Link to="/admin" className="hover:text-emerald-400">Admin</Link>
            </nav>
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-6 py-8">
          <Routes>
            <Route path="/" element={<HomeView />} />
            <Route
              path="/login"
              element={
                <RoleStub
                  title="OTP Auth & Synthetic eKYC"
                  description="Demo credentials: 9000000001-9000000004 (OTP 123456, synthetic PAN DEMO-PAN-1001). Owned by feat/web-ui-harshitha."
                />
              }
            />
            <Route
              path="/borrower"
              element={
                <RoleStub
                  title="Borrower Portal"
                  description="Submit 8-feature MSME applications, upload IPFS documents, and track repayments."
                />
              }
            />
            <Route
              path="/lender"
              element={
                <RoleStub
                  title="Lender Underwriting Console"
                  description="Inspect ML risk drivers, approve/reject loans, disburse funds, and test EVM guard reverts."
                />
              }
            />
            <Route
              path="/auditor"
              element={
                <RoleStub
                  title="Auditor Tamper-Proof Verifier"
                  description="Verify canonical Event #1 & on-chain anchors, simulate tamper, and restore state."
                />
              }
            />
            <Route
              path="/admin"
              element={
                <RoleStub
                  title="Admin Registry & Health"
                  description="Monitor Hardhat participants (#0..#19), IPFS storage mode, and ML model metrics."
                />
              }
            />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}

export default App;
