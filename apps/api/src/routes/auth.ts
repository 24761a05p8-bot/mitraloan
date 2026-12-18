import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Database } from 'sql.js';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { config } from '../config.js';
import { getDb } from '../db/sqlite.js';
import {
  findUserById,
  findUserByPhone,
  getNextAvailableHardhatIndex,
  getOtpCode,
  incrementOtpAttempts,
  insertSession,
  insertTransaction,
  insertUser,
  markOtpUsed,
  updateUserRoleAndVc,
  upsertOtpCode,
} from '../db/repositories.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';
import { getSmsProvider } from '../providers/index.js';
import {
  blockchainClient,
  getHardhatAddressForIndex,
} from '../services/blockchainClient.js';
import {
  FirebaseNotConfiguredError,
  FirebaseTokenInvalidError,
  isFirebaseAdminConfigured,
  verifyFirebaseIdToken,
} from '../services/firebaseAdmin.js';
import { signAuthToken } from '../services/jwtService.js';
import { sha256Hex } from '../services/piiGuard.js';
import { issueVerifiableCredential } from '../services/vcService.js';

const router = Router();
const DEMO_PHONE_REGEX = /^[6-9]\d{9}$/;
const MAX_OTP_ATTEMPTS = 3;
const SEEDED_PHONES = new Set(['9000000001', '9000000002', '9000000003', '9000000004']);

const requestOtpSchema = z.object({
  phoneNumber: z
    .string()
    .regex(DEMO_PHONE_REGEX, 'Must be a 10-digit demo number matching ^[6-9]\\d{9}$'),
});

const verifyOtpSchema = z.object({
  phoneNumber: z.string().regex(DEMO_PHONE_REGEX),
  otp: z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  role: z.enum(['BORROWER', 'LENDER', 'ADMIN', 'AUDITOR']).optional(),
  name: z.string().min(2).max(80).optional(),
});

const firebaseLoginSchema = z.object({
  idToken: z.string().min(10, 'Firebase ID token is required'),
  role: z.enum(['BORROWER', 'LENDER', 'ADMIN', 'AUDITOR']).optional(),
  name: z.string().min(2).max(80).optional(),
});

function hashesEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length || aHex.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
}

async function resolveOrCreateAuthenticatedUser(
  db: Database,
  params: { phoneNumber: string; role?: UserRole; name?: string }
): Promise<{ user: DemoUser; isNewUser: boolean } | { errorStatus: number; errorCode: string; message: string }> {
  const { phoneNumber, role, name } = params;
  let user = findUserByPhone(db, phoneNumber);
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    const accountIndex = getNextAvailableHardhatIndex(db);
    if (accountIndex === null) {
      return {
        errorStatus: 409,
        errorCode: 'NO_HARDHAT_ACCOUNTS_LEFT',
        message: 'All demo Hardhat accounts (#4..#19) are assigned.',
      };
    }

    const assignedRole: UserRole = role ?? 'BORROWER';
    const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
    const evmAddress = getHardhatAddressForIndex(accountIndex);
    const did = `did:mitraloan:user:${userId}`;
    const now = new Date().toISOString();

    const receipt = await blockchainClient.registerParticipant(evmAddress, assignedRole);
    const vc = issueVerifiableCredential({
      did,
      role: assignedRole,
      phoneNumber,
      kycStatus: 'PENDING',
      syntheticPanRef: null,
      evmAddress,
    });

    const newUser: DemoUser = {
      id: userId,
      name: name ?? `Demo ${assignedRole} (${phoneNumber.slice(-4)})`,
      role: assignedRole,
      phoneNumber,
      kycStatus: 'PENDING',
      syntheticPanRef: null,
      did,
      evmAddress,
      hardhatAccountIndex: accountIndex,
      vc,
      createdAt: now,
      updatedAt: now,
    };

    insertUser(db, newUser);
    insertTransaction(db, {
      id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      loanId: null,
      actorId: newUser.id,
      actorAddress: newUser.evmAddress,
      txType: 'PARTICIPANT_REGISTER',
      status: receipt ? 'CONFIRMED' : 'PENDING',
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      amount: null,
      errorName: null,
      errorReason: null,
      createdAt: now,
    });
    user = newUser;
  } else if (role && !SEEDED_PHONES.has(phoneNumber) && role !== user.role) {
    const now = new Date().toISOString();
    const receipt = await blockchainClient.registerParticipant(user.evmAddress, role);
    const updatedVc = issueVerifiableCredential({
      did: user.did,
      role,
      phoneNumber: user.phoneNumber,
      kycStatus: user.kycStatus,
      syntheticPanRef: user.syntheticPanRef,
      evmAddress: user.evmAddress,
    });
    updateUserRoleAndVc(db, user.id, role, updatedVc, now);
    insertTransaction(db, {
      id: `tx_${crypto.randomUUID().slice(0, 8)}`,
      loanId: null,
      actorId: user.id,
      actorAddress: user.evmAddress,
      txType: 'PARTICIPANT_REGISTER',
      status: receipt ? 'CONFIRMED' : 'PENDING',
      txHash: receipt?.txHash ?? null,
      blockNumber: receipt?.blockNumber ?? null,
      amount: null,
      errorName: null,
      errorReason: null,
      createdAt: now,
    });
    user = findUserById(db, user.id) ?? {
      ...user,
      role,
      vc: updatedVc,
      updatedAt: now,
    };
  }

  return { user, isNewUser };
}

router.get('/providers', (_req, res) => {
  res.json({
    otpProvider: config.otpProvider,
    smsProviderName: getSmsProvider().name,
    firebaseAdminConfigured: isFirebaseAdminConfigured(),
    kycProvider: config.kycProvider,
  });
});

router.post('/request-otp', async (req, res) => {
  const parsed = requestOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'INVALID_PHONE',
      message: parsed.error.issues[0]?.message ?? 'Invalid phone number',
    });
    return;
  }

  const db = await getDb();
  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = sha256Hex(otp);
  const expiresAt = Date.now() + 300_000;

  upsertOtpCode(db, parsed.data.phoneNumber, otpHash, expiresAt);

  const existingUser = findUserByPhone(db, parsed.data.phoneNumber);
  const result = await getSmsProvider().sendOtp(parsed.data.phoneNumber, otp);

  res.json({
    ...result,
    otpSent: true,
    isNewUser: !existingUser,
  });
});

router.post('/verify-otp', async (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: parsed.error.message });
    return;
  }

  const { phoneNumber, otp, role, name } = parsed.data;
  const db = await getDb();
  const otpRow = getOtpCode(db, phoneNumber);

  if (
    !otpRow ||
    otpRow.used ||
    Date.now() > otpRow.expiresAt ||
    otpRow.attempts >= MAX_OTP_ATTEMPTS
  ) {
    res.status(401).json({
      error: 'INVALID_OTP',
      message: 'Invalid, expired, already used, or max-attempt exceeded OTP',
    });
    return;
  }

  const providedHash = sha256Hex(otp);
  if (!hashesEqual(providedHash, otpRow.otpHash)) {
    incrementOtpAttempts(db, phoneNumber);
    res.status(401).json({ error: 'INVALID_OTP', message: 'Invalid or expired OTP' });
    return;
  }

  markOtpUsed(db, phoneNumber);

  const resolved = await resolveOrCreateAuthenticatedUser(db, { phoneNumber, role, name });
  if ('errorStatus' in resolved) {
    res.status(resolved.errorStatus).json({
      error: resolved.errorCode,
      message: resolved.message,
    });
    return;
  }

  const token = signAuthToken(resolved.user);
  insertSession(db, token, resolved.user.id, new Date().toISOString());

  res.json({ token, user: resolved.user, isNewUser: resolved.isNewUser });
});

router.post('/firebase-login', async (req, res) => {
  const parsed = firebaseLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: parsed.error.message });
    return;
  }

  try {
    const decoded = await verifyFirebaseIdToken(parsed.data.idToken);
    const db = await getDb();
    const resolved = await resolveOrCreateAuthenticatedUser(db, {
      phoneNumber: decoded.phoneNumber,
      role: parsed.data.role,
      name: parsed.data.name,
    });

    if ('errorStatus' in resolved) {
      res.status(resolved.errorStatus).json({
        error: resolved.errorCode,
        message: resolved.message,
      });
      return;
    }

    const token = signAuthToken(resolved.user);
    insertSession(db, token, resolved.user.id, new Date().toISOString());

    res.json({ token, user: resolved.user, isNewUser: resolved.isNewUser });
  } catch (err) {
    if (err instanceof FirebaseNotConfiguredError) {
      res.status(503).json({ error: err.code, message: err.message });
      return;
    }
    if (err instanceof FirebaseTokenInvalidError) {
      res.status(401).json({ error: err.code, message: err.message });
      return;
    }
    throw err;
  }
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

export default router;
