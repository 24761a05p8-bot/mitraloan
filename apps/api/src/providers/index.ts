import { config, type KycProviderMode, type OtpProviderMode } from '../config.js';
import type { KycProvider, PaymentProvider, SmsProvider } from './interfaces.js';
import {
  paymentProvider as localPaymentProvider,
  SimulatedKycProvider,
  SimulatedSmsProvider,
} from './localAdapters.js';
import { AndroidGatewaySmsProvider } from './androidGatewaySmsProvider.js';
import { OfficialPanKycProvider } from './officialKycProvider.js';
import { TwilioSmsProvider } from './twilioSmsProvider.js';

export interface ProviderSelectionConfig {
  otpProvider: OtpProviderMode;
  smsProvider?: OtpProviderMode;
  androidSmsUrl?: string;
  androidSmsUser?: string;
  androidSmsPassword?: string;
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
  const selected = cfg.smsProvider ?? cfg.otpProvider;
  if (selected === 'android_gateway') {
    return new AndroidGatewaySmsProvider({
      baseUrl: cfg.androidSmsUrl,
      username: cfg.androidSmsUser,
      password: cfg.androidSmsPassword,
      fallbackProvider: localSms,
    });
  }
  if (
    selected === 'twilio' &&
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
    (cfg.kycProvider === 'sandbox' ||
      cfg.kycProvider === 'cashfree' ||
      cfg.kycProvider === 'official') &&
    cfg.kycApiKey &&
    cfg.kycApiSecret
  ) {
    const resolvedBackend = cfg.kycProvider === 'cashfree' ? 'cashfree' : 'sandbox';
    return new OfficialPanKycProvider({
      provider: resolvedBackend,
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
