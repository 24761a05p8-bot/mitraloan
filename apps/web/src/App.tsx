import { useEffect, useState } from 'react';
import type { DemoUser } from '@mitraloan/shared';
import { AdminWorkspace } from './components/AdminWorkspace';
import { AuditorWorkspace } from './components/AuditorWorkspace';
import { AuthScreen } from './components/AuthScreen';
import { BorrowerWorkspace } from './components/BorrowerWorkspace';
import { LenderWorkspace } from './components/LenderWorkspace';
import { TopNav } from './components/TopNav';
import {
  apiClient,
  clearSession,
  loadSession,
  saveSession,
  type StoredSession,
} from './lib/api';

export function App() {
  const [session, setSession] = useState<StoredSession | null>(() => loadSession());
  const [bootstrapping, setBootstrapping] = useState<boolean>(() => Boolean(loadSession()));

  useEffect(() => {
    const existing = loadSession();
    if (!existing) {
      setBootstrapping(false);
      return;
    }

    apiClient
      .me(existing.token)
      .then((res) => {
        const refreshed = { token: existing.token, user: res.user };
        saveSession(refreshed);
        setSession(refreshed);
      })
      .catch(() => {
        clearSession();
        setSession(null);
      })
      .finally(() => {
        setBootstrapping(false);
      });
  }, []);

  const handleAuthenticated = (token: string, user: DemoUser) => {
    const next = { token, user };
    saveSession(next);
    setSession(next);
  };

  const handleUserUpdated = (user: DemoUser) => {
    if (!session) return;
    const next = { token: session.token, user };
    saveSession(next);
    setSession(next);
  };

  const handleSignOut = () => {
    clearSession();
    setSession(null);
  };

  if (bootstrapping) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] text-sm font-medium text-[#64748B]">
        Verifying MitraLoan session...
      </div>
    );
  }

  if (!session) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F294A]">
      <TopNav user={session.user} onSignOut={handleSignOut} />

      <main className="mx-auto max-w-7xl px-6 py-6">
        {session.user.role === 'BORROWER' && (
          <BorrowerWorkspace
            token={session.token}
            user={session.user}
            onUserUpdated={handleUserUpdated}
          />
        )}
        {session.user.role === 'LENDER' && (
          <LenderWorkspace token={session.token} user={session.user} />
        )}
        {session.user.role === 'ADMIN' && (
          <AdminWorkspace token={session.token} user={session.user} />
        )}
        {session.user.role === 'AUDITOR' && (
          <AuditorWorkspace token={session.token} user={session.user} />
        )}
      </main>

      <footer className="mx-auto max-w-7xl px-6 pb-8 pt-2 text-center text-xs text-[#64748B]">
        MitraLoan · Simulated Hackathon Environment — Synthetic Data Only · Zero real financial or PII services connected
      </footer>
    </div>
  );
}

export default App;
