import type { SmsProvider, SmsSendResult } from './interfaces.js';
import { SimulatedSmsProvider } from './localAdapters.js';

export interface TwilioSmsOptions {
  accountSid: string;
  authToken: string;
  from: string;
  fallbackProvider?: SmsProvider;
  timeoutMs?: number;
}

export class TwilioSmsProvider implements SmsProvider {
  readonly name = 'twilio-sms';
  private readonly accountSid: string;
  private readonly authToken: string;
  private readonly from: string;
  private readonly fallbackProvider: SmsProvider;
  private readonly timeoutMs: number;

  constructor(options: TwilioSmsOptions) {
    this.accountSid = options.accountSid;
    this.authToken = options.authToken;
    this.from = options.from;
    this.fallbackProvider = options.fallbackProvider ?? new SimulatedSmsProvider();
    this.timeoutMs = options.timeoutMs ?? 5000;
  }

  async sendOtp(phoneNumber: string, otp: string): Promise<SmsSendResult> {
    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(
      this.accountSid
    )}/Messages.json`;
    const basicAuth = Buffer.from(`${this.accountSid}:${this.authToken}`, 'utf8').toString('base64');
    const body = new URLSearchParams({
      To: `+91${phoneNumber}`,
      From: this.from,
      Body: `Your MitraLoan verification code is ${otp}. Valid for 5 minutes.`,
    });

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        console.warn(
          `[TwilioSmsProvider] HTTP ${res.status} sending OTP (${errText.slice(0, 120)}); falling back to local adapter.`
        );
        return this.fallbackProvider.sendOtp(phoneNumber, otp);
      }

      return {
        sent: true,
        phoneNumber,
        expiresInSeconds: 300,
        provider: this.name,
      };
    } catch (err) {
      console.warn(
        `[TwilioSmsProvider] Network/offline failure (${err instanceof Error ? err.message : String(err)}); falling back to local adapter.`
      );
      return this.fallbackProvider.sendOtp(phoneNumber, otp);
    }
  }
}
