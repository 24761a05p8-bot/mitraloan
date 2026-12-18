import { config, type KycProviderMode, type OtpProviderMode } from '../config.js';
import type { KycProvider, PaymentProvider, SmsProvider } from './interfaces.js';
import {
  paymentProvider as localPaymentProvider,
  SimulatedKycProvider,
  SimulatedSmsProvider,
} from './localAdapters.js';
import { OfficialPanKycProvider } from './officialKycProvider.js';
import { TwilioSmsProvider } from './twilioSmsProvider.js';

export interface ProviderSelectionConfig {
  otpProvider: OtpProviderMode;
  twilioAccountSid: string;
  twilioAuthToken: string;
  twilioFrom: string;
  kycProvider: KycProviderMode;
  kycApiBaseUrl: string;
  kycApiKey: string;
  kycApiSecret: string;
}

const localSms = new SimulatedSmsProvider();
const localKyc = new SimulatedKycProvider();

export function getSmsProvider(cfg: ProviderSelectionConfig = config): SmsProvider {
  if (
    cfg.otpProvider === 'twilio' &&
    cfg.twilioAccountSid &&
    cfg.twilioAuthToken &&
    cfg.twilioFrom
  ) {
    return new TwilioSmsProvider({
      accountSid: cfg.twilioAccountSid,
      authToken: cfg.twilioAuthToken,
      from: cfg.twilioFrom,
      fallbackProvider: localSms,
    });
  }
  return localSms;
}

export function getKycProvider(cfg: ProviderSelectionConfig = config): KycProvider {
  if (
    (cfg.kycProvider === 'sandbox' || cfg.kycProvider === 'cashfree') &&
    cfg.kycApiKey &&
    cfg.kycApiSecret
  ) {
    return new OfficialPanKycProvider({
      provider: cfg.kycProvider,
      apiBaseUrl: cfg.kycApiBaseUrl || undefined,
      apiKey: cfg.kycApiKey,
      apiSecret: cfg.kycApiSecret,
    });
  }
  return localKyc;
}

export function isLiveKycEnabled(cfg: ProviderSelectionConfig = config): boolean {
  return getKycProvider(cfg) instanceof OfficialPanKycProvider;
}

export function getPaymentProvider(): PaymentProvider {
  return localPaymentProvider;
}
