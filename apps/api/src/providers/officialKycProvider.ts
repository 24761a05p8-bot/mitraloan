import type { KycProvider, KycVerifyResult } from './interfaces.js';

export type OfficialPanBackend = 'sandbox' | 'cashfree';

export const OFFICIAL_PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

export class InvalidPanFormatError extends Error {
  readonly code = 'INVALID_PAN_FORMAT';
  constructor(message = 'PAN must be 10 characters matching AAAAA9999A format.') {
    super(message);
    this.name = 'InvalidPanFormatError';
  }
}

export class OfficialKycApiError extends Error {
  readonly code = 'KYC_PROVIDER_ERROR';
  constructor(message: string) {
    super(message);
    this.name = 'OfficialKycApiError';
  }
}

export function maskPan(rawPan: string): string {
  const normalized = rawPan.trim().toUpperCase();
  if (!OFFICIAL_PAN_REGEX.test(normalized)) {
    throw new InvalidPanFormatError();
  }
  return `XXXXX${normalized.slice(5, 9)}X`;
}

function normalizeNameForComparison(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toUpperCase();
}

function computeNameMatch(expectedName: string | undefined, registeredName: string | null): boolean | null {
  if (!expectedName || !expectedName.trim() || !registeredName) return null;
  const a = normalizeNameForComparison(expectedName);
  const b = normalizeNameForComparison(registeredName);
  if (a === b) return true;
  const aTokens = a.split(' ').filter(Boolean);
  const bTokens = new Set(b.split(' ').filter(Boolean));
  return aTokens.length > 0 && aTokens.every((t) => bTokens.has(t));
}

export interface OfficialPanKycOptions {
  provider: OfficialPanBackend;
  apiBaseUrl?: string;
  apiKey: string;
  apiSecret: string;
  timeoutMs?: number;
}

export class OfficialPanKycProvider implements KycProvider {
  readonly name: string;
  private readonly provider: OfficialPanBackend;
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly apiSecret: string;
  private readonly timeoutMs: number;

  constructor(options: OfficialPanKycOptions) {
    this.provider = options.provider;
    this.name = options.provider === 'sandbox' ? 'sandbox-pan-ekyc' : 'cashfree-pan-ekyc';
    this.baseUrl = (
      options.apiBaseUrl ||
      (options.provider === 'sandbox'
        ? 'https://api.sandbox.co.in'
        : 'https://api.cashfree.com')
    ).replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.apiSecret = options.apiSecret;
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  async verifySyntheticPan(rawPan: string, fullName?: string): Promise<KycVerifyResult> {
    const pan = rawPan.trim().toUpperCase();
    const maskedPan = maskPan(pan);

    if (this.provider === 'sandbox') {
      const endpoint = `${this.baseUrl}/kyc/pan/verify`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'x-api-secret': this.apiSecret,
          'x-api-version': '1.0',
        },
        body: JSON.stringify({
          '@entity': 'in.co.sandbox.kyc.pan_verification.request',
          pan,
          name_as_per_pan: fullName?.trim() ?? '',
          consent: 'Y',
          reason: 'MitraLoan Micro-Credit eKYC Verification',
        }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok) {
        const msg =
          typeof json.message === 'string'
            ? json.message
            : `Sandbox.co.in PAN verification failed with HTTP ${res.status}`;
        throw new OfficialKycApiError(msg);
      }

      const data = (json.data && typeof json.data === 'object' ? json.data : json) as Record<
        string,
        unknown
      >;
      const rawStatus = String(data.status ?? data.pan_status ?? '').toUpperCase();
      const statusValid = rawStatus === 'VALID' || rawStatus === 'ACTIVE' || data.valid === true;
      const registeredName =
        typeof data.full_name === 'string'
          ? data.full_name
          : typeof data.name_as_per_pan === 'string'
            ? data.name_as_per_pan
            : null;
      const apiNameMatch =
        typeof data.name_as_per_pan_match === 'boolean'
          ? data.name_as_per_pan_match
          : computeNameMatch(fullName, registeredName);
      const verified = statusValid && apiNameMatch !== false;

      return {
        verified,
        kycStatus: verified ? 'VERIFIED' : 'FAILED',
        syntheticPanRef: maskedPan,
        mode: 'LIVE_API',
        provider: this.name,
        registeredName,
        nameMatch: apiNameMatch,
        ...(verified
          ? {}
          : {
              reason: !statusValid
                ? `PAN status is ${rawStatus || 'INVALID'} according to Sandbox.co.in`
                : 'Name provided did not match registered PAN holder name.',
            }),
      };
    }

    // Cashfree Verification API: POST /verification/pan
    const endpoint = `${this.baseUrl}/verification/pan`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-client-id': this.apiKey,
        'x-client-secret': this.apiSecret,
      },
      body: JSON.stringify({
        pan,
        ...(fullName?.trim() ? { name: fullName.trim() } : {}),
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        typeof json.message === 'string'
          ? json.message
          : `Cashfree PAN verification failed with HTTP ${res.status}`;
      throw new OfficialKycApiError(msg);
    }

    const rawStatus = String(json.pan_status ?? '').toUpperCase();
    const statusValid = json.valid === true || rawStatus === 'VALID';
    const registeredName =
      typeof json.registered_name === 'string' ? json.registered_name : null;
    const scoreMatch =
      typeof json.name_match_score === 'number'
        ? json.name_match_score >= 60
        : computeNameMatch(fullName, registeredName);
    const verified = statusValid && scoreMatch !== false;

    return {
      verified,
      kycStatus: verified ? 'VERIFIED' : 'FAILED',
      syntheticPanRef: maskedPan,
      mode: 'LIVE_API',
      provider: this.name,
      registeredName,
      nameMatch: scoreMatch,
      ...(verified
        ? {}
        : {
            reason: !statusValid
              ? `PAN status is ${rawStatus || 'INVALID'} according to Cashfree.`
              : 'Name provided did not match registered PAN holder name.',
          }),
    };
  }
}
