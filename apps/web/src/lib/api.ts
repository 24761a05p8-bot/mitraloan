import type {
  DemoUser,
  InvalidActionType,
  LoanApplication,
  LoanNumericFeatures,
  LoanProduct,
  SimulateInvalidActionResponse,
  UserRole,
  VerificationReport,
} from '@mitraloan/shared';

const API_BASE = '/api';

async function requestJson<T>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers as Record<string, string> | undefined) },
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.message || data?.error || `HTTP ${res.status}`);
  }
  return data as T;
}

export const apiClient = {
  health: () => requestJson<{ status: string; services: Record<string, unknown> }>('/health'),
  requestOtp: (phoneNumber: string) =>
    requestJson<{ sent: boolean; demoOtp?: string }>('/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
    }),
  verifyOtp: (phoneNumber: string, otp: string, role?: UserRole, name?: string) =>
    requestJson<{ token: string; user: DemoUser; isNewUser: boolean }>('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber, otp, role, name }),
    }),
  verifyKyc: (token: string, syntheticPanRef: string) =>
    requestJson<{ verified: boolean; kycStatus: string }>('/identity/verify-kyc', {
      method: 'POST',
      body: JSON.stringify({ syntheticPanRef }),
    }, token),
  listProducts: () => requestJson<{ products: LoanProduct[] }>('/loan-products'),
  listLoans: () => requestJson<{ loans: LoanApplication[] }>('/loans'),
  createLoan: (token: string, payload: { productId: string; purpose: string; features: LoanNumericFeatures }) =>
    requestJson<{ loan: LoanApplication }>('/loans', {
      method: 'POST',
      body: JSON.stringify(payload),
    }, token),
  simulateInvalidAction: (token: string, loanId: string, action: InvalidActionType) =>
    fetch(`${API_BASE}/loans/${loanId}/simulate-invalid-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action }),
    }).then((r) => r.json() as Promise<SimulateInvalidActionResponse>),
  verifyLoanAudit: (loanId: string) =>
    requestJson<VerificationReport>(`/audit/loans/${loanId}/verify`),
};
