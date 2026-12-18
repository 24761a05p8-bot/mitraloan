import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, '../../../');
export const API_ROOT = path.resolve(__dirname, '../');

export type OtpProviderMode = 'local' | 'twilio' | 'firebase' | 'android_gateway';
export type KycProviderMode = 'local' | 'sandbox' | 'cashfree' | 'official';

function loadEnvFile(filePath: string): void {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(API_ROOT, '.env'));
loadEnvFile(path.join(REPO_ROOT, '.env'));

function parseOtpProvider(raw?: string): OtpProviderMode {
  const val = (raw ?? 'local').trim().toLowerCase();
  if (val === 'twilio' || val === 'firebase' || val === 'android_gateway') return val;
  return 'local';
}

function parseKycProvider(raw?: string): KycProviderMode {
  const val = (raw ?? 'local').trim().toLowerCase();
  if (val === 'sandbox' || val === 'cashfree' || val === 'official') return val;
  return 'local';
}

export function resolveFirebaseServiceAccountPath(rawPath?: string): string {
  const candidate = (
    rawPath ??
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH ??
    './firebase-service-account.json'
  ).trim();
  if (path.isAbsolute(candidate)) return candidate;
  const apiRelative = path.resolve(API_ROOT, candidate);
  if (fs.existsSync(apiRelative)) return apiRelative;
  return path.resolve(REPO_ROOT, candidate);
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  mlServiceUrl: process.env.ML_SERVICE_URL ?? 'http://127.0.0.1:8001',
  hardhatRpcUrl: process.env.HARDHAT_RPC_URL ?? 'http://127.0.0.1:8545',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://127.0.0.1:5173',
  sqliteDbPath: path.resolve(
    REPO_ROOT,
    process.env.SQLITE_DB_PATH ?? './data/mitraloan.db'
  ),
  ipfsKuboUrl: process.env.IPFS_KUBO_URL ?? 'http://127.0.0.1:5001',
  ipfsBlockstoreDir: path.resolve(
    REPO_ROOT,
    process.env.IPFS_BLOCKSTORE_DIR ?? './data/ipfs_blocks'
  ),
  ipfsTimeoutMs: Number(process.env.IPFS_TIMEOUT_MS ?? 1500),
  deploymentFilePath: path.resolve(
    REPO_ROOT,
    'packages/contracts/deployments/localhost.json'
  ),
  get otpProvider(): OtpProviderMode {
    return parseOtpProvider(process.env.SMS_PROVIDER || process.env.OTP_PROVIDER);
  },
  get smsProvider(): OtpProviderMode {
    return parseOtpProvider(process.env.SMS_PROVIDER || process.env.OTP_PROVIDER);
  },
  get androidSmsUrl(): string {
    return (process.env.ANDROID_SMS_URL ?? '').trim();
  },
  get androidSmsUser(): string {
    return (process.env.ANDROID_SMS_USER ?? '').trim();
  },
  get androidSmsPassword(): string {
    return (process.env.ANDROID_SMS_PASSWORD ?? '').trim();
  },
  get twilioAccountSid(): string {
    return (process.env.TWILIO_ACCOUNT_SID ?? '').trim();
  },
  get twilioAuthToken(): string {
    return (process.env.TWILIO_AUTH_TOKEN ?? '').trim();
  },
  get twilioFrom(): string {
    return (process.env.TWILIO_FROM ?? '').trim();
  },
  get firebaseServiceAccountPath(): string {
    return resolveFirebaseServiceAccountPath(process.env.FIREBASE_SERVICE_ACCOUNT_PATH);
  },
  get kycProvider(): KycProviderMode {
    return parseKycProvider(process.env.KYC_PROVIDER);
  },
  get kycApiBaseUrl(): string {
    return (process.env.KYC_API_BASE_URL ?? '').trim();
  },
  get kycApiKey(): string {
    return (process.env.KYC_API_KEY ?? '').trim();
  },
  get kycApiSecret(): string {
    return (process.env.KYC_API_SECRET ?? '').trim();
  },
};
