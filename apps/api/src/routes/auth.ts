import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Database } from 'sql.js';
import type { DemoUser, UserRole } from '@mitraloan/shared';
import { config } from '../config.js';
import { getDb } from '../db/sqlite.js';
import {
  findUserByEmail,
  findUserById,
  findUserByPhone,
  findUserByUsernameWithSecret,
  getNextAccountCode,
  getNextAvailableHardhatIndex,
  getOtpCode,
  incrementOtpAttempts,
  insertSession,
  insertTransaction,
  insertUser,
  markOtpUsed,
  updateUserMobileVerified,
  updateUserOnboardingProfile,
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
import {
  hashPanSalted,
  hashPassword,
  isAtLeast18,
  maskPanForAccount,
  STANDARD_PAN_REGEX,
  verifyPassword,
} from '../services/security.js';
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

const passwordLoginSchema = z.object({
  username: z.string().trim().min(3, 'Username is required').max(64),
  password: z.string().min(1, 'Password is required').max(128),
});

const checkAvailabilitySchema = z.object({
  username: z.string().trim().optional(),
  phoneNumber: z.string().trim().optional(),
  email: z.string().trim().optional(),
});

const registerBorrowerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(80),
  dob: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be YYYY-MM-DD'),
  email: z.string().trim().email('Enter a valid email address').max(120),
  address: z.string().trim().min(6, 'Residential address is required').max(240),
  pan: z
    .string()
    .trim()
    .transform((v) => v.toUpperCase())
    .refine((v) => STANDARD_PAN_REGEX.test(v), 'PAN must match real Indian structure (e.g. ABCPK1234K)'),
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(40, 'Username must be at most 40 characters')
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username can contain letters, numbers, dots, underscores, or hyphens'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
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

    const roleTitle = assignedRole.charAt(0) + assignedRole.slice(1).toLowerCase();
    const resolvedName = name?.trim() || `${roleTitle} · ${phoneNumber.slice(-4)}`;

    const newUser: DemoUser = {
      id: userId,
      name: resolvedName,
      role: assignedRole,
      phoneNumber,
      kycStatus: 'PENDING',
      syntheticPanRef: null,
      did,
      evmAddress,
      hardhatAccountIndex: accountIndex,
      vc,
      fullName: resolvedName,
      accountCode: getNextAccountCode(db),
      accountStatus: 'ACTIVE',
      mobileVerified: true,
      panVerified: false,
      hasPassword: false,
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
  } else {
    if (user.accountStatus === 'REVOKED') {
      return {
        errorStatus: 403,
        errorCode: 'ACCOUNT_REVOKED',
        message: 'This account has been deactivated by an administrator.',
      };
    }

    const now = new Date().toISOString();
    if (!user.mobileVerified) {
      updateUserMobileVerified(db, user.id, now);
      user = findUserById(db, user.id) ?? { ...user, mobileVerified: true, updatedAt: now };
    }

    if (role && !SEEDED_PHONES.has(phoneNumber) && role !== user.role) {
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

router.post('/check-availability', async (req, res) => {
  const parsed = checkAvailabilitySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'INVALID_REQUEST', message: 'Invalid availability check payload' });
    return;
  }
  const db = await getDb();
  const usernameTaken = Boolean(
    parsed.data.username && findUserByUsernameWithSecret(db, parsed.data.username)
  );
  const phoneTaken = Boolean(
    parsed.data.phoneNumber && findUserByPhone(db, parsed.data.phoneNumber)
  );
  const emailTaken = Boolean(parsed.data.email && findUserByEmail(db, parsed.data.email));

  res.json({
    available: !usernameTaken && !phoneTaken && !emailTaken,
    conflicts: {
      username: usernameTaken,
      phoneNumber: phoneTaken,
      email: emailTaken,
    },
  });
});

router.post('/register-borrower', requireAuth, async (req: AuthenticatedRequest, res) => {
  const parsed = registerBorrowerSchema.safeParse(req.body);
  if (!parsed.success || !req.user) {
    res.status(400).json({
      error: 'INVALID_REGISTRATION',
      message: parsed.error?.issues[0]?.message ?? 'Invalid borrower onboarding details',
    });
    return;
  }

  const { fullName, dob, email, address, pan, username, password } = parsed.data;
  if (!isAtLeast18(dob)) {
    res.status(400).json({
      error: 'UNDERAGE_BORROWER',
      message: 'Borrower must be at least 18 years old.',
    });
    return;
  }

  const db = await getDb();
  const existingUsername = findUserByUsernameWithSecret(db, username);
  if (existingUsername && existingUsername.user.id !== req.user.id) {
    res.status(409).json({
      error: 'USERNAME_TAKEN',
      message: 'This username is already registered. Choose another username.',
    });
    return;
  }

  const existingEmail = findUserByEmail(db, email);
  if (existingEmail && existingEmail.id !== req.user.id) {
    res.status(409).json({
      error: 'EMAIL_TAKEN',
      message: 'This email address is already linked to another account.',
    });
    return;
  }

  const maskedPan = maskPanForAccount(pan);
  const panHash = hashPanSalted(pan);
  const passwordHash = hashPassword(password);
  const accountCode = req.user.accountCode ?? getNextAccountCode(db);
  const now = new Date().toISOString();

  updateUserOnboardingProfile(db, req.user.id, {
    fullName,
    dob,
    email,
    address,
    maskedPan,
    panHash,
    username,
    passwordHash,
    accountCode,
    updatedAt: now,
  });

  const updatedUser = findUserById(db, req.user.id);
  res.status(200).json({
    registered: true,
    maskedPan,
    accountCode: updatedUser?.accountCode ?? accountCode,
    user: updatedUser,
  });
});

router.post('/login', async (req, res) => {
  const parsed = passwordLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'INVALID_REQUEST',
      message: parsed.error.issues[0]?.message ?? 'Username and password are required',
    });
    return;
  }

  const db = await getDb();
  const record = findUserByUsernameWithSecret(db, parsed.data.username);
  if (!record || !verifyPassword(parsed.data.password, record.passwordHash)) {
    res.status(401).json({
      error: 'INVALID_CREDENTIALS',
      message: 'Invalid username or password.',
    });
    return;
  }

  if (record.user.accountStatus === 'REVOKED') {
    res.status(403).json({
      error: 'ACCOUNT_REVOKED',
      message: 'This account has been deactivated by an administrator.',
    });
    return;
  }

  const token = signAuthToken(record.user);
  insertSession(db, token, record.user.id, new Date().toISOString());
  res.json({ token, user: record.user });
});

router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ user: req.user });
});

export default router;
