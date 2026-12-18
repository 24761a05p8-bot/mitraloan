import type { KycStatus } from '@mitraloan/shared';

export interface SmsSendResult {
  sent: boolean;
  phoneNumber: string;
  expiresInSeconds: number;
  provider?: string;
  demoOtp?: string;
}

export interface SmsProvider {
  readonly name: string;
  sendOtp(phoneNumber: string, otp: string): Promise<SmsSendResult>;
}

export interface KycVerifyResult {
  verified: boolean;
  kycStatus: KycStatus;
  syntheticPanRef: string;
  mode?: 'SANDBOX_DEMO' | 'LIVE_API';
  provider?: string;
  nameMatch?: boolean | null;
  registeredName?: string | null;
  reason?: string;
}

export interface KycProvider {
  readonly name: string;
  verifySyntheticPan(syntheticPanRef: string, fullName?: string): Promise<KycVerifyResult>;
}

export interface PaymentTransferResult {
  settled: boolean;
  referenceId: string;
  amount: number;
  provider: string;
}

export interface PaymentProvider {
  readonly name: string;
  disburse(loanId: string, toAddress: string, amount: number): Promise<PaymentTransferResult>;
  collectRepayment(loanId: string, fromAddress: string, amount: number): Promise<PaymentTransferResult>;
}
