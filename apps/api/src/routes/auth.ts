import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { getDb } from '../db/sqlite.js';
import {
  findUserByPhone,
  getNextAvailableHardhatIndex,
  getOtpCode,
  incrementOtpAttempts,
  insertSession,
  insertTransaction,
  insertUser,
  markOtpUsed,
  upsertOtpCode,
} from '../db/repositories.js';
import { smsProvider } from '../providers/localAdapters.js';
import {
  blockchainClient,
  getHardhatAddressForIndex,
} from '../services/blockchainClient.js';
import { signAuthToken } from '../services/jwtService.js';
import { sha256Hex } from '../services/piiGuard.js';
import { issueVerifiableCredential } from '../services/vcService.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();
const DEMO_PHONE_REGEX = /^[6-9]\d{9}$/;
const MAX_OTP_ATTEMPTS = 3;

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

function hashesEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length || aHex.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
}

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
  const otp = String(crypto.randomInt(100000, 999999));
  const otpHash = sha256Hex(otp);
  const expiresAt = Date.now() + 300_000;

  upsertOtpCode(db, parsed.data.phoneNumber, otpHash, expiresAt);

  const existingUser = findUserByPhone(db, parsed.data.phoneNumber);
  const result = await smsProvider.sendOtp(parsed.data.phoneNumber, otp);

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

  let user = findUserByPhone(db, phoneNumber);
  let isNewUser = false;

  if (!user) {
    isNewUser = true;
    const accountIndex = getNextAvailableHardhatIndex(db);
    if (accountIndex === null) {
      res.status(409).json({
        error: 'NO_HARDHAT_ACCOUNTS_LEFT',
        message: 'All demo Hardhat accounts (#4..#19) are assigned.',
      });
      return;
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
  }

  const token = signAuthToken(user);
  insertSession(db, token, user.id, new Date().toISOString());

  res.json({ token, user, isNewUser });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

export default router;
