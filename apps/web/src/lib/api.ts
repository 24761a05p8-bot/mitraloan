import type {
  AuditEvent,
  DemoUser,
  DocumentRecord,
  InvalidActionType,
  LoanApplication,
  LoanNumericFeatures,
  LoanProduct,
  RiskAssessment,
  SimulateInvalidActionResponse,
  TransactionRecord,
  UserRole,
  VerifiableCredential,
  VerificationReport,
} from '@mitraloan/shared';

const API_BASE = '/api';
const SESSION_STORAGE_KEY = 'mitraloan_session_v1';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export interface StoredSession {
  token: string;
  user: DemoUser;
}

export function saveSession(session: StoredSession): void {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
}

export function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    if (!parsed?.token || !parsed?.user?.id) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  localStorage.removeItem(SESSION_STORAGE_KEY);
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function shortHash(val: string | null | undefined, start = 10, end = 6): string {
  if (!val) return '—';
  if (val.length <= start + end + 3) return val;
  return `${val.slice(0, start)}...${val.slice(-end)}`;
}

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

  let data: Record<string, unknown> = {};
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    data = {};
  }

  if (!res.ok) {
    const code = typeof data.error === 'string' ? data.error : `HTTP_${res.status}`;
    const msg =
      typeof data.message === 'string'
        ? data.message
        : typeof data.error === 'string'
          ? data.error
          : `Request failed with HTTP ${res.status}`;
    throw new ApiError(code, msg, res.status);
  }
  return data as T;
}

export interface HealthResponse {
  status: string;
  timestamp: string;
  services: {
    sqlite: boolean;
    hardhat: boolean;
    ml: boolean;
    ipfsMode: 'KUBO' | 'LOCAL_BLOCKSTORE';
  };
  providers?: {
    otp: 'local' | 'twilio' | 'firebase';
    smsAdapter: string;
    firebaseAdmin: boolean;
    kyc: 'local' | 'sandbox' | 'cashfree';
    kycAdapter: string;
    liveKyc: boolean;
  };
}

export interface KycConfigResponse {
  kycProvider: 'local' | 'sandbox' | 'cashfree';
  providerName: string;
  liveApi: boolean;
  mode: 'LIVE_API' | 'SANDBOX_DEMO';
}

export interface MlModelInfoResponse {
  modelName: string;
  modelVersion: string;
  protectedAttributesExcluded: string[];
  featureNames: Array<keyof LoanNumericFeatures>;
  derivedFeatures?: string[];
  datasetSize?: number;
  defaultRate?: number;
  anomalyRate?: number;
  cvMetrics?: {
    rocAuc?: number;
    rocAucStd?: number;
    f1Weighted?: number;
    brierScore?: number;
    [key: string]: number | undefined;
  };
  knownLimitations?: string[];
  trainedAt?: string;
}

export interface RequestOtpResponse {
  sent: boolean;
  phoneNumber: string;
  expiresInSeconds: number;
  provider?: string;
  demoOtp?: string;
  otpSent?: boolean;
  isNewUser?: boolean;
}

export interface VerifyKycResponse {
  verified: boolean;
  kycStatus: 'PENDING' | 'VERIFIED' | 'FAILED';
  syntheticPanRef: string;
  mode?: 'SANDBOX_DEMO' | 'LIVE_API';
  provider?: string;
  nameMatch?: boolean | null;
  registeredName?: string | null;
  vc: VerifiableCredential | null;
  reason?: string;
}

export interface VerifyVcResponse {
  valid: boolean;
  issuer: string;
  subjectDid: string;
  role: UserRole;
  reason?: string;
}

export interface LoanDetailResponse {
  loan: LoanApplication;
  riskAssessment: RiskAssessment | null;
  documents: DocumentRecord[];
  transactions: TransactionRecord[];
  auditEvents: AuditEvent[];
}

export interface DocumentVerifyResponse {
  cid: string;
  sha256: string;
  byteMatch: boolean;
  onChainMatch: boolean;
  fileName: string;
  mimeType: string;
  base64Content: string;
}

export const apiClient = {
  health: () => requestJson<HealthResponse>('/health'),

  getMlModelInfo: () => requestJson<MlModelInfoResponse>('/ml/model-info'),

  requestOtp: (phoneNumber: string) =>
    requestJson<RequestOtpResponse>('/auth/request-otp', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber }),
    }),

  verifyOtp: (phoneNumber: string, otp: string, role?: UserRole, name?: string) =>
    requestJson<{ token: string; user: DemoUser; isNewUser: boolean }>('/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify({ phoneNumber, otp, role, name }),
    }),

  firebaseLogin: (idToken: string, role?: UserRole, name?: string) =>
    requestJson<{ token: string; user: DemoUser; isNewUser: boolean }>('/auth/firebase-login', {
      method: 'POST',
      body: JSON.stringify({ idToken, role, name }),
    }),

  me: (token: string) => requestJson<{ user: DemoUser }>('/auth/me', {}, token),

  getKycConfig: () => requestJson<KycConfigResponse>('/identity/kyc-config'),

  verifyKyc: (token: string, syntheticPanRef: string, fullName?: string) =>
    requestJson<VerifyKycResponse>(
      '/identity/verify-kyc',
      {
        method: 'POST',
        body: JSON.stringify({
          syntheticPanRef,
          pan: syntheticPanRef,
          ...(fullName?.trim() ? { fullName: fullName.trim() } : {}),
        }),
      },
      token
    ),

  verifyVc: (vc: VerifiableCredential) =>
    requestJson<VerifyVcResponse>('/identity/verify', {
      method: 'POST',
      body: JSON.stringify({ vc }),
    }),

  listProducts: () => requestJson<{ products: LoanProduct[] }>('/loan-products'),

  listLoans: (params?: { borrowerId?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.borrowerId) qs.set('borrowerId', params.borrowerId);
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString();
    return requestJson<{ loans: LoanApplication[] }>(`/loans${query ? `?${query}` : ''}`);
  },

  getLoanDetail: (loanId: string) => requestJson<LoanDetailResponse>(`/loans/${loanId}`),

  createLoan: (
    token: string,
    payload: { productId: string; purpose: string; features: LoanNumericFeatures }
  ) =>
    requestJson<{
      loan: LoanApplication;
      riskAssessment: RiskAssessment;
      auditEvents: AuditEvent[];
    }>(
      '/loans',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token
    ),

  uploadDocument: (token: string, loanId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return requestJson<{ document: DocumentRecord; auditEvent: AuditEvent }>(
      `/loans/${loanId}/documents`,
      {
        method: 'POST',
        body: form,
      },
      token
    );
  },

  verifyDocumentCid: (cid: string) =>
    requestJson<DocumentVerifyResponse>(`/documents/${encodeURIComponent(cid)}`),

  getDocumentRawUrl: (cid: string) => `${API_BASE}/documents/${encodeURIComponent(cid)}?format=raw`,

  decideLoan: (token: string, loanId: string, decision: 'APPROVE' | 'REJECT', reason?: string) =>
    requestJson<{ loan: LoanApplication; transaction: TransactionRecord; auditEvent: AuditEvent }>(
      `/loans/${loanId}/decision`,
      {
        method: 'POST',
        body: JSON.stringify({ decision, reason }),
      },
      token
    ),

  disburseLoan: (token: string, loanId: string) =>
    requestJson<{ loan: LoanApplication; transaction: TransactionRecord; auditEvent: AuditEvent }>(
      `/loans/${loanId}/disburse`,
      {
        method: 'POST',
      },
      token
    ),

  repayLoan: (token: string, loanId: string, amount: number) =>
    requestJson<{ loan: LoanApplication; transaction: TransactionRecord; auditEvent: AuditEvent }>(
      `/loans/${loanId}/repay`,
      {
        method: 'POST',
        body: JSON.stringify({ amount }),
      },
      token
    ),

  simulateInvalidAction: async (
    token: string,
    loanId: string,
    action: InvalidActionType
  ): Promise<{ status: number; data: SimulateInvalidActionResponse }> => {
    const res = await fetch(`${API_BASE}/loans/${loanId}/simulate-invalid-action`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action }),
    });
    const data = (await res.json()) as SimulateInvalidActionResponse & { message?: string; error?: string };
    if (!res.ok && res.status !== 409) {
      throw new ApiError(
        data.error ?? `HTTP_${res.status}`,
        data.message ?? `HTTP ${res.status}`,
        res.status
      );
    }
    return { status: res.status, data };
  },

  listAuditLogs: (token: string) =>
    requestJson<{ auditEvents: AuditEvent[]; transactions: TransactionRecord[] }>(
      '/audit/logs',
      {},
      token
    ),

  verifyLoanAudit: (loanId: string) =>
    requestJson<VerificationReport>(`/audit/loans/${loanId}/verify`),

  simulateTamper: (loanId: string, body?: { field?: string; delta?: number }) =>
    requestJson<{ tampered: true; loanId: string; fieldMutated: string }>(
      `/audit/loans/${loanId}/simulate-tamper`,
      {
        method: 'POST',
        body: JSON.stringify(body ?? {}),
      }
    ),

  restoreTamper: (loanId: string) =>
    requestJson<{ restored: true; loanId: string }>(
      `/audit/loans/${loanId}/restore-tamper`,
      {
        method: 'POST',
      }
    ),
};
