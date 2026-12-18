import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { getDb, execSql, queryOne } from '../db/sqlite.js';
import {
  getNextAvailableHardhatIndex,
  insertTransaction,
  mapUserRow,
} from '../db/repositories.js';
import { smsProvider } from '../providers/localAdapters.js';
import {
  blockchainClient,
  getHardhatAddressForIndex,
} from '../services/blockchainClient.js';
import { issueVerifiableCredential } from '../services/vcService.js';
import { requireAuth, type AuthenticatedRequest } from '../middleware/auth.js';

const router = Router();
const DEMO_PHONE_REGEX = /^[6-9]\d{9}$/;
const DEMO_OTP = '123456';

const requestOtpSchema = z.object({
  phoneNumber: z.string().regex(DEMO_PHONE_REGEX, 'Must be a 10-digit demo number matching ^[6-9]\\d{9}$'),
});

const verifyOtpSchema = z.object({
  phoneNumber: z.string().regex(DEMO_PHONE_REGEX),
  otp: z.string().min(4).max(8),
  role: z.enum(['BORROWER', 'LENDER', 'ADMIN', 'AUDITOR']).optional(),
  name: z.string().min(2).max(80).optional(),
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
  const expiresAt = Date.now() + 300_000;
  execSql(
    db,
    `INSERT INTO otp_codes (phone_number, otp, expires_at) VALUES (?, ?, ?)
     ON CONFLICT(phone_number) DO UPDATE SET otp = excluded.otp, expires_at = excluded.expires_at`,
    [parsed.data.phoneNumber, DEMO_OTP, expiresAt]
  );

  const result = await smsProvider.sendOtp(parsed.data.phoneNumber, DEMO_OTP);
  res.json(result);
});

router.post('/verify-otp', async (req, res) => {
  const parsed = verifyOtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: parsed.error.message });
    return;
  }

  const { phoneNumber, otp, role, name } = parsed.data;
  const db = await getDb();
  const otpRow = queryOne<{ otp: string; expires_at: number }>(
    db,
    'SELECT otp, expires_at FROM otp_codes WHERE phone_number = ?',
    [phoneNumber]
  );

  const validOtp =
    otp === DEMO_OTP ||
    (otpRow && otpRow.otp === otp && Number(otpRow.expires_at) >= Date.now());
  if (!validOtp) {
    res.status(401).json({ error: 'INVALID_OTP', message: 'Invalid or expired OTP' });
    return;
  }

  const existingRow = queryOne(db, 'SELECT * FROM users WHERE phone_number = ?', [phoneNumber]);
  let user: DemoUser;
  let isNewUser = false;

  if (existingRow) {
    user = mapUserRow(existingRow);
  } else {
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
    const did = `did:mitraloan:${assignedRole.toLowerCase()}:${phoneNumber}`;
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

    user = {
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

    execSql(
      db,
      `INSERT INTO users (id, name, role, phone_number, kyc_status, synthetic_pan_ref, did, evm_address, hardhat_account_index, vc_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.name,
        user.role,
        user.phoneNumber,
        user.kycStatus,
        user.syntheticPanRef,
        user.did,
        user.evmAddress,
        user.hardhatAccountIndex,
        JSON.stringify(user.vc),
        user.createdAt,
        user.updatedAt,
      ]
    );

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
  }

  const token = `ml_demo_${crypto.randomBytes(16).toString('hex')}`;
  execSql(
    db,
    'INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)',
    [token, user.id, new Date().toISOString()]
  );

  res.json({ token, user, isNewUser });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

export default router;
