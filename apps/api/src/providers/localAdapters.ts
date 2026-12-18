import crypto from 'node:crypto';
import { detectRealPii } from '../services/piiGuard.js';
import type {
  KycProvider,
  KycVerifyResult,
  PaymentProvider,
  PaymentTransferResult,
  SmsProvider,
  SmsSendResult,
} from './interfaces.js';

const DEMO_PAN_PASS_REGEX = /^DEMO-PAN-[A-Z0-9]{4,}$/i;
export const INDIAN_PAN_STRUCTURE_REGEX = /^[A-Z]{3}[PCHABGJLFT][A-Z][0-9]{4}[A-Z]$/;

export class RealPiiBlockedError extends Error {
  readonly code = 'REAL_PII_BLOCKED';
  constructor(message: string) {
    super(message);
    this.name = 'RealPiiBlockedError';
  }
}

export class InvalidSyntheticTokenError extends Error {
  readonly code = 'INVALID_SYNTHETIC_PAN';
  constructor(message: string) {
    super(message);
    this.name = 'InvalidSyntheticTokenError';
  }
}

export class SimulatedSmsProvider implements SmsProvider {
  readonly name = 'simulated-local-sms';

  async sendOtp(phoneNumber: string, otp: string): Promise<SmsSendResult> {
    return {
      sent: true,
      phoneNumber,
      expiresInSeconds: 300,
      provider: this.name,
      demoOtp: otp,
    };
  }
}

export class SimulatedKycProvider implements KycProvider {
  readonly name = 'simulated-pan-ekyc';

  async verifySyntheticPan(rawRef: string, _fullName?: string): Promise<KycVerifyResult> {
    const ref = rawRef.trim().toUpperCase();

    if (detectRealPii(rawRef) || detectRealPii(ref)) {
      throw new RealPiiBlockedError(
        'Real Indian PAN or Aadhaar numbers are strictly blocked in demo mode. Use synthetic token DEMO-PAN-XXXX.'
      );
    }

    if (ref === 'DEMO-PAN-FAIL') {
      return {
        verified: false,
        kycStatus: 'FAILED',
        syntheticPanRef: ref,
        mode: 'SANDBOX_DEMO',
        provider: this.name,
        nameMatch: null,
        registeredName: null,
        reason: 'Simulated eKYC verification failed for DEMO-PAN-FAIL.',
      };
    }

    if (!DEMO_PAN_PASS_REGEX.test(ref)) {
      throw new InvalidSyntheticTokenError(
        'Synthetic PAN reference must match DEMO-PAN-XXXX (or DEMO-PAN-FAIL).'
      );
    }

    return {
      verified: true,
      kycStatus: 'VERIFIED',
      syntheticPanRef: ref,
      mode: 'SANDBOX_DEMO',
      provider: this.name,
      nameMatch: null,
      registeredName: null,
    };
  }
}

export class SimulatedPaymentProvider implements PaymentProvider {
  readonly name = 'simulated-upi-escrow';

  async disburse(
    loanId: string,
    _toAddress: string,
    amount: number
  ): Promise<PaymentTransferResult> {
    return {
      settled: true,
      referenceId: `DISB-${loanId.slice(0, 8)}-${crypto.randomBytes(3).toString('hex')}`,
      amount,
      provider: this.name,
    };
  }

  async collectRepayment(
    loanId: string,
    _fromAddress: string,
    amount: number
  ): Promise<PaymentTransferResult> {
    return {
      settled: true,
      referenceId: `REPAY-${loanId.slice(0, 8)}-${crypto.randomBytes(3).toString('hex')}`,
      amount,
      provider: this.name,
    };
  }
}

export const smsProvider: SmsProvider = new SimulatedSmsProvider();
export const kycProvider: KycProvider = new SimulatedKycProvider();
export const paymentProvider: PaymentProvider = new SimulatedPaymentProvider();
