import type { SmsProvider, SmsSendResult } from './interfaces.js';
import { SimulatedSmsProvider } from './localAdapters.js';

export interface AndroidGatewaySmsOptions {
  baseUrl?: string;
  username?: string;
  password?: string;
  fallbackProvider?: SmsProvider;
  timeoutMs?: number;
}

/**
 * Normalizes an Indian phone number to E.164 (+91XXXXXXXXXX).
 */
export function normalizeIndianE164(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '');
  const tenDigit =
    digits.length === 12 && digits.startsWith('91')
      ? digits.slice(2)
      : digits.length === 11 && digits.startsWith('0')
        ? digits.slice(1)
        : digits.length >= 10
          ? digits.slice(-10)
          : digits;
  return `+91${tenDigit}`;
}

/**
 * Local Android SIM SMS Gateway adapter for capcom6/android-sms-gateway.
 * Sends POST ${ANDROID_SMS_URL}/messages (falls back to /message on HTTP 404)
 * with HTTP Basic Auth and cleanly falls back to local OTP delivery if unreachable.
 */
export class AndroidGatewaySmsProvider implements SmsProvider {
  readonly name = 'android-sms-gateway';
  private readonly baseUrl: string;
  private readonly username: string;
  private readonly password: string;
  private readonly fallbackProvider: SmsProvider;
  private readonly timeoutMs: number;

  constructor(options: AndroidGatewaySmsOptions = {}) {
    this.baseUrl = (options.baseUrl ?? process.env.ANDROID_SMS_URL ?? '')
      .trim()
      .replace(/\/+$/, '');
    this.username = (options.username ?? process.env.ANDROID_SMS_USER ?? '').trim();
    this.password = (options.password ?? process.env.ANDROID_SMS_PASSWORD ?? '').trim();
    this.fallbackProvider = options.fallbackProvider ?? new SimulatedSmsProvider();
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  private async postSms(endpoint: string, basicAuth: string, payload: string): Promise<Response> {
    return fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      },
      body: payload,
      signal: AbortSignal.timeout(this.timeoutMs),
    });
  }

  async sendOtp(phoneNumber: string, otp: string): Promise<SmsSendResult> {
    const e164 = normalizeIndianE164(phoneNumber);
    const localDigits = e164.slice(3);

    if (!this.baseUrl || !this.username || !this.password) {
      console.warn(
        '[AndroidGatewaySmsProvider] Missing ANDROID_SMS_URL/USER/PASSWORD; falling back to local adapter.'
      );
      return this.fallbackProvider.sendOtp(localDigits, otp);
    }

    const basicAuth = Buffer.from(`${this.username}:${this.password}`, 'utf8').toString('base64');
    const payload = JSON.stringify({
      textMessage: {
        text: `Your MitraLoan OTP is ${otp}. Valid for 5 minutes.`,
      },
      phoneNumbers: [e164],
    });

    try {
      let res = await this.postSms(`${this.baseUrl}/messages`, basicAuth, payload);
      if (res.status === 404) {
        res = await this.postSms(`${this.baseUrl}/message`, basicAuth, payload);
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(
          `[AndroidGatewaySmsProvider] HTTP ${res.status} sending OTP (${errText.slice(0, 120)}); falling back to local adapter.`
        );
        return this.fallbackProvider.sendOtp(localDigits, otp);
      }

      return {
        sent: true,
        phoneNumber: localDigits,
        expiresInSeconds: 300,
        provider: this.name,
      };
    } catch (err) {
      console.warn(
        `[AndroidGatewaySmsProvider] Gateway unreachable (${err instanceof Error ? err.message : String(err)}); falling back to local adapter.`
      );
      return this.fallbackProvider.sendOtp(localDigits, otp);
    }
  }
}
