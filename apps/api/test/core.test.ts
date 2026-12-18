import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { VerifiableCredential } from '@mitraloan/shared';
import { config } from '../src/config.js';
import { seedLoanProduct } from '../src/db/repositories.js';
import { getDb, resetDbForTests } from '../src/db/sqlite.js';
import { createApp } from '../src/index.js';
import {
  getKycProvider,
  getSmsProvider,
  isLiveKycEnabled,
} from '../src/providers/index.js';
import {
  kycProvider,
  RealPiiBlockedError,
} from '../src/providers/localAdapters.js';
import {
  InvalidPanFormatError,
  maskPan,
  OfficialPanKycProvider,
} from '../src/providers/officialKycProvider.js';
import {
  AndroidGatewaySmsProvider,
  normalizeIndianE164,
} from '../src/providers/androidGatewaySmsProvider.js';
import { TwilioSmsProvider } from '../src/providers/twilioSmsProvider.js';
import { computeImmutableApplicationHash } from '../src/services/canonicalHash.js';
import {
  normalizeIndianPhoneNumber,
  setFirebaseTokenVerifierForTests,
} from '../src/services/firebaseAdmin.js';
import { DualModeIpfsClient } from '../src/services/ipfsClient.js';
import {
  issueVerifiableCredential,
  verifyVerifiableCredential,
} from '../src/services/vcService.js';

async function startTestServer(): Promise<{
  baseUrl: string;
  tmpDir: string;
  close: () => Promise<void>;
}> {
  // Isolate tests from live LAN/cloud SMS & KYC credentials in local .env
  process.env.SMS_PROVIDER = 'local';
  process.env.OTP_PROVIDER = 'local';
  process.env.KYC_PROVIDER = 'local';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitraloan-api-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  resetDbForTests(dbPath);
  const db = await getDb(dbPath);

  seedLoanProduct(db, {
    id: 'prod_kirana',
    name: 'Kirana Working Capital',
    description: 'Working capital for micro retailers',
    minAmount: 10000,
    maxAmount: 250000,
    annualInterestRateBps: 1200,
    minTenureMonths: 3,
    maxTenureMonths: 24,
    active: true,
  });

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    tmpDir,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
      resetDbForTests();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

async function loginDemoUser(
  baseUrl: string,
  phoneNumber: string,
  role: 'BORROWER' | 'LENDER' | 'ADMIN' | 'AUDITOR',
  name: string
) {
  const reqOtp = await fetch(`${baseUrl}/api/auth/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber }),
  });
  assert.equal(reqOtp.status, 200);
  const otpPayload = (await reqOtp.json()) as {
    otpSent: boolean;
    sent: boolean;
    demoOtp: string;
    expiresInSeconds: number;
    isNewUser: boolean;
  };
  assert.equal(otpPayload.otpSent, true);
  assert.equal(otpPayload.sent, true);
  assert.equal(otpPayload.expiresInSeconds, 300);
  assert.match(otpPayload.demoOtp, /^\d{6}$/);

  const verOtp = await fetch(`${baseUrl}/api/auth/verify-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      phoneNumber,
      otp: otpPayload.demoOtp,
      role,
      name,
    }),
  });
  assert.equal(verOtp.status, 200);
  return {
    otpPayload,
    auth: (await verOtp.json()) as {
      token: string;
      isNewUser: boolean;
      user: {
        id: string;
        role: string;
        did: string;
        vc: VerifiableCredential;
      };
    },
  };
}

test('Event #1 canonical hash ignores mutable lifecycle fields and catches immutable tampering', () => {
  const base = {
    id: 'loan_001',
    borrowerId: 'usr_001',
    borrowerDid: 'did:mitraloan:borrower:9000000001',
    borrowerEvmAddress: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
    productId: 'prod_kirana',
    purpose: 'Inventory restocking',
    monthlyIncome: 65000,
    monthlyExpenses: 28000,
    existingDebtObligations: 4000,
    requestedAmount: 75000,
    tenureMonths: 12,
    businessVintageMonths: 36,
    avgMonthlyDigitalTxnVolume: 52000,
    pastOnTimeRepaymentRatio: 0.95,
    createdAt: '2026-12-18T00:00:00.000Z',
  };

  const h1 = computeImmutableApplicationHash(base);
  const h2 = computeImmutableApplicationHash({ ...base });
  assert.equal(h1, h2);

  const tampered = computeImmutableApplicationHash({
    ...base,
    requestedAmount: 175000,
  });
  assert.notEqual(h1, tampered);
});

test('KYC provider blocks real PAN and Aadhaar with RealPiiBlockedError', async () => {
  await assert.rejects(
    () => kycProvider.verifySyntheticPan('ABCDE1234F'),
    RealPiiBlockedError
  );
  await assert.rejects(
    () => kycProvider.verifySyntheticPan('1234-5678-9012'),
    RealPiiBlockedError
  );

  const failRes = await kycProvider.verifySyntheticPan('DEMO-PAN-FAIL');
  assert.equal(failRes.verified, false);
  assert.equal(failRes.kycStatus, 'FAILED');

  const passRes = await kycProvider.verifySyntheticPan('DEMO-PAN-1001');
  assert.equal(passRes.verified, true);
  assert.equal(passRes.kycStatus, 'VERIFIED');
});

test('Ed25519 VC issuance and verification detects signature tampering', () => {
  const vc = issueVerifiableCredential({
    did: 'did:mitraloan:user:usr_test_1',
    role: 'BORROWER',
    phoneNumber: '9000000001',
    kycStatus: 'VERIFIED',
    syntheticPanRef: 'DEMO-PAN-1001',
    evmAddress: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  });

  const ok = verifyVerifiableCredential(vc);
  assert.equal(ok.valid, true);

  const forged = {
    ...vc,
    credentialSubject: { ...vc.credentialSubject, role: 'ADMIN' as const },
  };
  const bad = verifyVerifiableCredential(forged);
  assert.equal(bad.valid, false);
});

test('Dual-mode IPFS client falls back to CIDv1 blockstore and verifies bytes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mitraloan-ipfs-'));
  try {
    const client = new DualModeIpfsClient('http://127.0.0.1:59999', tmpDir, 150);

    const payload = Buffer.from('MitraLoan invoice proof #1', 'utf8');
    const put = await client.uploadBytes(payload, 'invoice.txt');
    assert.equal(put.storageBackend, 'LOCAL_BLOCKSTORE');
    assert.ok(put.cid.startsWith('bafk'));

    const fetched = await client.downloadVerified(put.cid, put.sha256);
    assert.equal(fetched.toString('utf8'), 'MitraLoan invoice proof #1');

    await assert.rejects(
      () => client.downloadVerified(put.cid, '0'.repeat(64)),
      /BYTE_INTEGRITY_MISMATCH/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Integration: Any-phone OTP, single-use replay 401, attempt lockout, and PII regex guard 400', async () => {
  const srv = await startTestServer();
  try {
    // 1. Real PII blocked in text input (Aadhaar with hyphens & PAN)
    const piiNameRes = await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: '9876543210',
        otp: '111111',
        name: 'User 1234-5678-9012',
      }),
    });
    assert.equal(piiNameRes.status, 400);
    const piiBody = (await piiNameRes.json()) as { error: string };
    assert.equal(piiBody.error, 'REAL_PII_BLOCKED');

    // 2. Request OTP for any synthetic 10-digit phone & test 3-attempt limit
    const req1 = await fetch(`${srv.baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: '9876543210' }),
    });
    assert.equal(req1.status, 200);
    const otp1 = (await req1.json()) as { demoOtp: string; isNewUser: boolean };
    assert.equal(otp1.isNewUser, true);

    const wrongOtp = otp1.demoOtp === '000000' ? '999999' : '000000';
    for (let i = 0; i < 3; i++) {
      const badTry = await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phoneNumber: '9876543210', otp: wrongOtp }),
      });
      assert.equal(badTry.status, 401);
    }

    // 4th attempt even with correct OTP must fail with 401
    const lockedRes = await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: '9876543210', otp: otp1.demoOtp }),
    });
    assert.equal(lockedRes.status, 401);

    // 3. Fresh OTP succeeds, mints DID under did:mitraloan:user:<id>, and rejects replay
    const { auth } = await loginDemoUser(srv.baseUrl, '9876543210', 'BORROWER', 'Ramesh Kirana');
    assert.equal(auth.isNewUser, true);
    assert.equal(auth.user.did, `did:mitraloan:user:${auth.user.id}`);

    // Replay same OTP -> 401
    const req2 = await fetch(`${srv.baseUrl}/api/auth/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: '9876543210' }),
    });
    const otp2 = (await req2.json()) as { demoOtp: string; isNewUser: boolean };
    assert.equal(otp2.isNewUser, false);

    const okLogin = await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: '9876543210', otp: otp2.demoOtp }),
    });
    assert.equal(okLogin.status, 200);

    const replayLogin = await fetch(`${srv.baseUrl}/api/auth/verify-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneNumber: '9876543210', otp: otp2.demoOtp }),
    });
    assert.equal(replayLogin.status, 401);
  } finally {
    await srv.close();
  }
});

test('Integration: Demo PAN pass/fail, real PAN 400, and Ed25519 VC verification endpoint', async () => {
  const srv = await startTestServer();
  try {
    const { auth } = await loginDemoUser(srv.baseUrl, '9811111111', 'BORROWER', 'Sita Textiles');

    // Real PAN rejected with 400
    const realPanRes = await fetch(`${srv.baseUrl}/api/identity/verify-kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ syntheticPanRef: 'ABCDE1234F' }),
    });
    assert.equal(realPanRes.status, 400);

    // DEMO-PAN-FAIL returns FAILED
    const failRes = await fetch(`${srv.baseUrl}/api/identity/verify-kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ syntheticPanRef: 'DEMO-PAN-FAIL' }),
    });
    assert.equal(failRes.status, 200);
    const failBody = (await failRes.json()) as { verified: boolean; kycStatus: string; vc: null };
    assert.equal(failBody.verified, false);
    assert.equal(failBody.kycStatus, 'FAILED');
    assert.equal(failBody.vc, null);

    // DEMO-PAN-1001 returns VERIFIED + Ed25519 VC
    const passRes = await fetch(`${srv.baseUrl}/api/identity/verify-kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`,
      },
      body: JSON.stringify({ syntheticPanRef: 'DEMO-PAN-1001' }),
    });
    assert.equal(passRes.status, 200);
    const passBody = (await passRes.json()) as {
      verified: boolean;
      kycStatus: string;
      vc: VerifiableCredential;
    };
    assert.equal(passBody.verified, true);
    assert.equal(passBody.kycStatus, 'VERIFIED');
    assert.equal(passBody.vc.credentialSubject.kycStatus, 'VERIFIED');

    // Verify valid VC
    const validCheck = await fetch(`${srv.baseUrl}/api/identity/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vc: passBody.vc }),
    });
    assert.equal(validCheck.status, 200);
    assert.equal(((await validCheck.json()) as { valid: boolean }).valid, true);

    // Verify tampered VC fails
    const tamperedVc: VerifiableCredential = {
      ...passBody.vc,
      credentialSubject: { ...passBody.vc.credentialSubject, role: 'ADMIN' },
    };
    const invalidCheck = await fetch(`${srv.baseUrl}/api/identity/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vc: tamperedVc }),
    });
    assert.equal(invalidCheck.status, 200);
    assert.equal(((await invalidCheck.json()) as { valid: boolean }).valid, false);
  } finally {
    await srv.close();
  }
});

test('Integration: JWT RBAC 403, loan lifecycle, failed tx logging, and IPFS byte-verified retrieval', async () => {
  const srv = await startTestServer();
  const createdCids: string[] = [];
  try {
    const borrower = (await loginDemoUser(srv.baseUrl, '9822222221', 'BORROWER', 'Borrower One')).auth;
    const lender = (await loginDemoUser(srv.baseUrl, '9822222222', 'LENDER', 'Lender One')).auth;
    const auditor = (await loginDemoUser(srv.baseUrl, '9822222223', 'AUDITOR', 'Auditor One')).auth;

    // Forged JWT returns 401
    const badJwtRes = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(badJwtRes.status, 401);

    // LENDER cannot submit a borrower loan -> 403
    const lenderLoanRes = await fetch(`${srv.baseUrl}/api/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lender.token}`,
      },
      body: JSON.stringify({
        productId: 'prod_kirana',
        purpose: 'Unauthorized role test',
        features: {
          monthlyIncome: 60000,
          monthlyExpenses: 25000,
          existingDebtObligations: 3000,
          requestedAmount: 50000,
          tenureMonths: 12,
          businessVintageMonths: 24,
          avgMonthlyDigitalTxnVolume: 45000,
          pastOnTimeRepaymentRatio: 0.92,
        },
      }),
    });
    assert.equal(lenderLoanRes.status, 403);

    // BORROWER cannot access auditor logs -> 403; AUDITOR can -> 200
    const borrowerAuditLogs = await fetch(`${srv.baseUrl}/api/audit/logs`, {
      headers: { Authorization: `Bearer ${borrower.token}` },
    });
    assert.equal(borrowerAuditLogs.status, 403);

    const auditorLogs = await fetch(`${srv.baseUrl}/api/audit/logs`, {
      headers: { Authorization: `Bearer ${auditor.token}` },
    });
    assert.equal(auditorLogs.status, 200);

    // BORROWER submits valid loan -> 201
    const createRes = await fetch(`${srv.baseUrl}/api/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrower.token}`,
      },
      body: JSON.stringify({
        productId: 'prod_kirana',
        purpose: 'Dairy cold chain expansion',
        features: {
          monthlyIncome: 80000,
          monthlyExpenses: 30000,
          existingDebtObligations: 5000,
          requestedAmount: 50000,
          tenureMonths: 12,
          businessVintageMonths: 36,
          avgMonthlyDigitalTxnVolume: 60000,
          pastOnTimeRepaymentRatio: 0.95,
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const created = (await createRes.json()) as { loan: { id: string; totalDue: number } };

    // BORROWER cannot approve own loan -> 403
    const borrowerApproveRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrower.token}`,
      },
      body: JSON.stringify({ decision: 'APPROVE' }),
    });
    assert.equal(borrowerApproveRes.status, 403);

    // Disallowed MIME type rejected by multer -> 400
    const badForm = new FormData();
    badForm.append('file', new Blob([Buffer.from('pngdata')], { type: 'image/png' }), 'photo.png');
    const badUploadRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${borrower.token}` },
      body: badForm,
    });
    assert.equal(badUploadRes.status, 400);

    // Allowed MIME type (text/plain) uploaded to IPFS -> 201
    const docBytes = Buffer.from('GST Return Q3 verified summary', 'utf8');
    const goodForm = new FormData();
    goodForm.append('file', new Blob([docBytes], { type: 'text/plain' }), 'gst-q3.txt');
    const uploadRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${borrower.token}` },
      body: goodForm,
    });
    assert.equal(uploadRes.status, 201);
    const uploaded = (await uploadRes.json()) as {
      document: { id: string; cid: string; sha256: string };
    };
    createdCids.push(uploaded.document.cid);

    // Retrieve via GET /api/documents/:cid (JSON byte-verified) & ?format=raw
    const docVerifyRes = await fetch(`${srv.baseUrl}/api/documents/${uploaded.document.cid}`);
    assert.equal(docVerifyRes.status, 200);
    const docVerify = (await docVerifyRes.json()) as {
      cid: string;
      sha256: string;
      byteMatch: boolean;
      onChainMatch: boolean;
      fileName: string;
      mimeType: string;
      base64Content: string;
    };
    assert.equal(docVerify.cid, uploaded.document.cid);
    assert.equal(docVerify.sha256, uploaded.document.sha256);
    assert.equal(docVerify.byteMatch, true);
    assert.equal(Buffer.from(docVerify.base64Content, 'base64').toString('utf8'), 'GST Return Q3 verified summary');

    const rawRes = await fetch(`${srv.baseUrl}/api/documents/${uploaded.document.cid}?format=raw`);
    assert.equal(rawRes.status, 200);
    assert.equal(await rawRes.text(), 'GST Return Q3 verified summary');

    // LENDER approves and disburses
    const approveRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lender.token}`,
      },
      body: JSON.stringify({ decision: 'APPROVE' }),
    });
    assert.equal(approveRes.status, 200);

    const disburseRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/disburse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${lender.token}` },
    });
    assert.equal(disburseRes.status, 200);

    // Valid repayment succeeds + over-repayment logs FAILED transaction
    const repayRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/repay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrower.token}`,
      },
      body: JSON.stringify({ amount: 5000 }),
    });
    assert.equal(repayRes.status, 200);

    const overRepayRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}/repay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrower.token}`,
      },
      body: JSON.stringify({ amount: created.loan.totalDue + 9999 }),
    });
    assert.equal(overRepayRes.status, 409);

    const detailRes = await fetch(`${srv.baseUrl}/api/loans/${created.loan.id}`);
    const detail = (await detailRes.json()) as {
      transactions: Array<{ status: string; errorName: string | null }>;
    };
    assert.ok(detail.transactions.some((t) => t.status === 'FAILED' && t.errorName === 'OverRepayment'));

    // Tamper blockstore byte on disk -> byteMatch: false, raw -> 409
    const blockFile = path.join(config.ipfsBlockstoreDir, path.basename(uploaded.document.cid));
    if (fs.existsSync(blockFile)) {
      fs.writeFileSync(blockFile, Buffer.from('CORRUPTED_BYTES', 'utf8'));
      const tamperedDocRes = await fetch(`${srv.baseUrl}/api/documents/${uploaded.document.cid}`);
      assert.equal(tamperedDocRes.status, 200);
      const tamperedDoc = (await tamperedDocRes.json()) as { byteMatch: boolean };
      assert.equal(tamperedDoc.byteMatch, false);

      const tamperedRawRes = await fetch(`${srv.baseUrl}/api/documents/${uploaded.document.cid}?format=raw`);
      assert.equal(tamperedRawRes.status, 409);
    }
  } finally {
    for (const cid of createdCids) {
      const blockFile = path.join(config.ipfsBlockstoreDir, path.basename(cid));
      if (fs.existsSync(blockFile)) {
        fs.rmSync(blockFile, { force: true });
      }
    }
    await srv.close();
  }
});

test('Integration: Non-seeded role switch updates SQLite + VC, and Single Active Loan enforces 409 ACTIVE_LOAN_EXISTS', async () => {
  const srv = await startTestServer();
  try {
    // 1. Register non-seeded phone as BORROWER, then switch to LENDER and verify role + VC update
    const asBorrower = await loginDemoUser(srv.baseUrl, '9833333331', 'BORROWER', 'MultiRole Demo');
    assert.equal(asBorrower.auth.user.role, 'BORROWER');
    assert.equal(asBorrower.auth.user.vc.credentialSubject.role, 'BORROWER');

    const switched = await loginDemoUser(srv.baseUrl, '9833333331', 'LENDER', 'MultiRole Demo');
    assert.equal(switched.auth.isNewUser, false);
    assert.equal(switched.auth.user.role, 'LENDER');
    assert.equal(switched.auth.user.vc.credentialSubject.role, 'LENDER');

    // Switch back to BORROWER for loan test
    const borrowerAuth = (await loginDemoUser(srv.baseUrl, '9833333331', 'BORROWER', 'MultiRole Demo')).auth;
    const lenderAuth = (await loginDemoUser(srv.baseUrl, '9833333332', 'LENDER', 'Reviewer One')).auth;

    const loanBody = {
      productId: 'prod_kirana',
      purpose: 'Inventory restock single-loan rule check',
      features: {
        monthlyIncome: 75000,
        monthlyExpenses: 30000,
        existingDebtObligations: 4000,
        requestedAmount: 40000,
        tenureMonths: 12,
        businessVintageMonths: 24,
        avgMonthlyDigitalTxnVolume: 50000,
        pastOnTimeRepaymentRatio: 0.93,
      },
    };

    // First loan succeeds (201, status SCORED)
    const firstRes = await fetch(`${srv.baseUrl}/api/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerAuth.token}`,
      },
      body: JSON.stringify(loanBody),
    });
    assert.equal(firstRes.status, 201);
    const firstData = (await firstRes.json()) as { loan: { id: string } };

    // Second concurrent loan must return 409 ACTIVE_LOAN_EXISTS
    const secondRes = await fetch(`${srv.baseUrl}/api/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerAuth.token}`,
      },
      body: JSON.stringify(loanBody),
    });
    assert.equal(secondRes.status, 409);
    const conflictData = (await secondRes.json()) as { error: string; activeLoanId: string };
    assert.equal(conflictData.error, 'ACTIVE_LOAN_EXISTS');
    assert.equal(conflictData.activeLoanId, firstData.loan.id);

    // Once rejected (terminal state), borrower may apply again
    const rejectRes = await fetch(`${srv.baseUrl}/api/loans/${firstData.loan.id}/decision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${lenderAuth.token}`,
      },
      body: JSON.stringify({ decision: 'REJECT', reason: 'Resetting for re-application' }),
    });
    assert.equal(rejectRes.status, 200);

    const retryRes = await fetch(`${srv.baseUrl}/api/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerAuth.token}`,
      },
      body: JSON.stringify(loanBody),
    });
    assert.equal(retryRes.status, 201);
  } finally {
    await srv.close();
  }
});

test('Unit: PAN masking, OfficialPanKycProvider (sandbox & cashfree), and provider factory', async () => {
  assert.equal(maskPan('abcde1234f'), 'XXXXX1234X');
  assert.throws(() => maskPan('BAD-PAN'), InvalidPanFormatError);

  const defaultCfg = {
    otpProvider: 'local' as const,
    twilioAccountSid: '',
    twilioAuthToken: '',
    twilioFrom: '',
    kycProvider: 'local' as const,
    kycApiBaseUrl: '',
    kycApiKey: '',
    kycApiSecret: '',
  };
  assert.equal(getSmsProvider(defaultCfg).name, 'simulated-local-sms');
  assert.equal(getKycProvider(defaultCfg).name, 'simulated-pan-ekyc');
  assert.equal(isLiveKycEnabled(defaultCfg), false);

  const twilioCfg = {
    ...defaultCfg,
    otpProvider: 'twilio' as const,
    twilioAccountSid: 'AC123',
    twilioAuthToken: 'tok123',
    twilioFrom: '+15005550006',
  };
  assert.equal(getSmsProvider(twilioCfg).name, 'twilio-sms');

  const sandboxCfg = {
    ...defaultCfg,
    kycProvider: 'sandbox' as const,
    kycApiKey: 'key_live',
    kycApiSecret: 'sec_live',
  };
  assert.equal(getKycProvider(sandboxCfg).name, 'sandbox-pan-ekyc');
  assert.equal(isLiveKycEnabled(sandboxCfg), true);

  const origFetch = globalThis.fetch;
  try {
    // 1. Sandbox.co.in mock verification + masked PAN check
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: {
            status: 'VALID',
            full_name: 'ASHA KIRANA ENTERPRISES',
            name_as_per_pan_match: true,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const sandbox = new OfficialPanKycProvider({
      provider: 'sandbox',
      apiKey: 'key_test',
      apiSecret: 'sec_test',
    });
    const sandboxRes = await sandbox.verifySyntheticPan('ABCDE1234F', 'Asha Kirana');
    assert.equal(sandboxRes.verified, true);
    assert.equal(sandboxRes.kycStatus, 'VERIFIED');
    assert.equal(sandboxRes.syntheticPanRef, 'XXXXX1234X');
    assert.equal(sandboxRes.mode, 'LIVE_API');
    assert.equal(sandboxRes.nameMatch, true);

    // 2. Cashfree mock verification + fallback when Twilio fails
    globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('twilio.com')) {
        return new Response('Offline', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          valid: true,
          pan_status: 'VALID',
          registered_name: 'RAMESH VERMA',
          name_match_score: 92,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const cashfree = new OfficialPanKycProvider({
      provider: 'cashfree',
      apiKey: 'cf_id',
      apiSecret: 'cf_sec',
    });
    const cfRes = await cashfree.verifySyntheticPan('PQRST5678K', 'Ramesh Verma');
    assert.equal(cfRes.verified, true);
    assert.equal(cfRes.syntheticPanRef, 'XXXXX5678X');
    assert.equal(cfRes.nameMatch, true);

    const twilio = new TwilioSmsProvider({
      accountSid: 'AC123',
      authToken: 'tok123',
      from: '+15005550006',
    });
    const smsFallback = await twilio.sendOtp('9876543210', '654321');
    assert.equal(smsFallback.sent, true);
    assert.equal(smsFallback.demoOtp, '654321');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Integration: Firebase Phone Auth /api/auth/firebase-login & role normalization', async () => {
  assert.equal(normalizeIndianPhoneNumber('+91 9876543210'), '9876543210');
  assert.equal(normalizeIndianPhoneNumber('12345'), null);

  const srv = await startTestServer();
  try {
    // 1. Without Firebase configured -> 503 FIREBASE_NOT_CONFIGURED
    const unconfiguredRes = await fetch(`${srv.baseUrl}/api/auth/firebase-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'dummy-firebase-token-value', role: 'LENDER' }),
    });
    assert.equal(unconfiguredRes.status, 503);
    const uncfgBody = (await unconfiguredRes.json()) as { error: string };
    assert.equal(uncfgBody.error, 'FIREBASE_NOT_CONFIGURED');

    // 2. Verified Firebase ID token creates user with requested role + Ed25519 VC
    setFirebaseTokenVerifierForTests(async () => ({
      uid: 'fb_uid_test_1',
      phoneNumber: '9844444441',
    }));
    const fbRes = await fetch(`${srv.baseUrl}/api/auth/firebase-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: 'verified-firebase-id-token-payload',
        role: 'LENDER',
        name: 'Firebase Lender Unit',
      }),
    });
    assert.equal(fbRes.status, 200);
    const fbBody = (await fbRes.json()) as {
      token: string;
      isNewUser: boolean;
      user: { role: string; phoneNumber: string; vc: VerifiableCredential };
    };
    assert.equal(fbBody.isNewUser, true);
    assert.equal(fbBody.user.role, 'LENDER');
    assert.equal(fbBody.user.phoneNumber, '9844444441');
    assert.equal(fbBody.user.vc.credentialSubject.role, 'LENDER');

    // 3. Re-login with AUDITOR role updates non-seeded phone cleanly
    const fbSwitchRes = await fetch(`${srv.baseUrl}/api/auth/firebase-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idToken: 'verified-firebase-id-token-payload',
        role: 'AUDITOR',
      }),
    });
    assert.equal(fbSwitchRes.status, 200);
    const switched = (await fbSwitchRes.json()) as {
      isNewUser: boolean;
      user: { role: string; vc: VerifiableCredential };
    };
    assert.equal(switched.isNewUser, false);
    assert.equal(switched.user.role, 'AUDITOR');
    assert.equal(switched.user.vc.credentialSubject.role, 'AUDITOR');
  } finally {
    setFirebaseTokenVerifierForTests(null);
    await srv.close();
  }
});

test('Integration: 3-step borrower onboarding, masked PAN storage, password login, and Admin account revocation', async () => {
  const srv = await startTestServer();
  try {
    // 1. Check availability
    const availRes = await fetch(`${srv.baseUrl}/api/auth/check-availability`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'rohan.kulkarni',
        phoneNumber: '9855555551',
        email: 'rohan@mitraloan.in',
      }),
    });
    assert.equal(availRes.status, 200);
    assert.equal(((await availRes.json()) as { available: boolean }).available, true);

    // 2. Mobile OTP verification (Step 2)
    const { auth: borrowerOtpAuth } = await loginDemoUser(
      srv.baseUrl,
      '9855555551',
      'BORROWER',
      'Rohan Kulkarni'
    );

    // 3. Register borrower profile with standard-format PAN (must NOT be blocked by piiGuard)
    // First reject underage DOB
    const underageRes = await fetch(`${srv.baseUrl}/api/auth/register-borrower`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerOtpAuth.token}`,
      },
      body: JSON.stringify({
        fullName: 'Rohan Kulkarni',
        dob: '2015-05-01',
        email: 'rohan@mitraloan.in',
        address: '42 MG Road, Pune, Maharashtra 411001',
        pan: 'ABCPS1234K',
        username: 'rohan.kulkarni',
        password: 'StrongPassword#1',
      }),
    });
    assert.equal(underageRes.status, 400);
    assert.equal(((await underageRes.json()) as { error: string }).error, 'UNDERAGE_BORROWER');

    // Valid 18+ registration succeeds and masks PAN
    const regRes = await fetch(`${srv.baseUrl}/api/auth/register-borrower`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerOtpAuth.token}`,
      },
      body: JSON.stringify({
        fullName: 'Rohan Kulkarni',
        dob: '1994-05-12',
        email: 'rohan@mitraloan.in',
        address: '42 MG Road, Pune, Maharashtra 411001',
        pan: 'ABCPK1234K',
        username: 'rohan.kulkarni',
        password: 'StrongPassword#1',
      }),
    });
    assert.equal(regRes.status, 200);
    const regBody = (await regRes.json()) as {
      registered: boolean;
      maskedPan: string;
      accountCode: string;
      user: { maskedPan: string; passwordHash?: string; panHash?: string; accountStatus: string };
    };
    assert.equal(regBody.registered, true);
    assert.equal(regBody.maskedPan, 'XXXXX1234K');
    assert.equal(regBody.user.maskedPan, 'XXXXX1234K');
    assert.equal(regBody.user.passwordHash, undefined);
    assert.equal(regBody.user.panHash, undefined);
    assert.equal(regBody.user.accountStatus, 'ACTIVE');
    assert.match(regBody.accountCode, /^ML-\d{6}$/);

    // 4a. PAN 5th-character name mismatch returns HTTP 422
    const mismatchRes = await fetch(`${srv.baseUrl}/api/identity/kyc/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerOtpAuth.token}`,
      },
      body: JSON.stringify({ pan: 'ABCPS1234K', fullName: 'Rohan Kulkarni' }),
    });
    assert.equal(mismatchRes.status, 422);
    const mismatchBody = (await mismatchRes.json()) as {
      verified: boolean;
      error: string;
      message: string;
    };
    assert.equal(mismatchBody.verified, false);
    assert.equal(mismatchBody.error, 'PAN_NAME_MISMATCH');
    assert.equal(
      mismatchBody.message,
      'PAN holder name mismatch: 5th character does not match applicant name'
    );

    // 4b. Matching PAN & KYC verification issues Ed25519 VC under mitraloan-trust-authority
    const kycRes = await fetch(`${srv.baseUrl}/api/identity/kyc/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${borrowerOtpAuth.token}`,
      },
      body: JSON.stringify({ pan: 'ABCPK1234K', fullName: 'Rohan Kulkarni' }),
    });
    assert.equal(kycRes.status, 200);
    const kycBody = (await kycRes.json()) as {
      verified: boolean;
      kycStatus: string;
      kycStatusLabel: string;
      maskedPan: string;
      registeredName: string;
      message: string;
      vc: VerifiableCredential;
      user: { panVerified: boolean; mobileVerified: boolean; id: string };
    };
    assert.equal(kycBody.verified, true);
    assert.equal(kycBody.kycStatus, 'VERIFIED');
    assert.equal(kycBody.kycStatusLabel, 'Verified · Name Match');
    assert.equal(kycBody.maskedPan, 'XXXXX1234K');
    assert.equal(kycBody.registeredName, 'Rohan Kulkarni');
    assert.equal(
      kycBody.message,
      'PAN & KYC verified (XXXXX1234K). Signed Ed25519 Verifiable Credential issued.'
    );
    assert.equal(kycBody.vc.issuer, 'did:mitraloan:issuer:mitraloan-trust-authority');
    assert.equal(kycBody.user.panVerified, true);
    assert.equal(kycBody.user.mobileVerified, true);
    assert.equal(verifyVerifiableCredential(kycBody.vc).valid, true);

    // 4c. Account-level KYC document upload works without any loanId
    const idProofForm = new FormData();
    idProofForm.append(
      'file',
      new Blob([Buffer.from('KYC Identity Proof Summary', 'utf8')], { type: 'text/plain' }),
      'kyc-proof.txt'
    );
    const acctUploadRes = await fetch(`${srv.baseUrl}/api/documents/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${borrowerOtpAuth.token}` },
      body: idProofForm,
    });
    assert.equal(acctUploadRes.status, 201);
    const acctUpload = (await acctUploadRes.json()) as {
      document: { loanId: string; cid: string };
    };
    assert.equal(acctUpload.document.loanId, `kyc_${kycBody.user.id}`);
    assert.ok(acctUpload.document.cid.startsWith('bafk'));

    const acctDocsListRes = await fetch(`${srv.baseUrl}/api/documents/account/me`, {
      headers: { Authorization: `Bearer ${borrowerOtpAuth.token}` },
    });
    assert.equal(acctDocsListRes.status, 200);
    const acctDocsList = (await acctDocsListRes.json()) as {
      documents: Array<{ cid: string }>;
    };
    assert.ok(acctDocsList.documents.some((d) => d.cid === acctUpload.document.cid));

    // Verify GET /api/documents/:cid/file inline + attachment + X-IPFS-SHA256-Verified: true
    const inlineFileRes = await fetch(`${srv.baseUrl}/api/documents/${acctUpload.document.cid}/file`, {
      headers: { Authorization: `Bearer ${borrowerOtpAuth.token}` },
    });
    assert.equal(inlineFileRes.status, 200);
    assert.equal(inlineFileRes.headers.get('x-ipfs-sha256-verified'), 'true');
    assert.match(inlineFileRes.headers.get('content-disposition') ?? '', /^inline;/i);
    assert.equal(await inlineFileRes.text(), 'KYC Identity Proof Summary');

    const dlFileRes = await fetch(
      `${srv.baseUrl}/api/documents/${acctUpload.document.cid}/file?download=1`,
      { headers: { Authorization: `Bearer ${borrowerOtpAuth.token}` } }
    );
    assert.equal(dlFileRes.status, 200);
    assert.equal(dlFileRes.headers.get('x-ipfs-sha256-verified'), 'true');
    assert.match(dlFileRes.headers.get('content-disposition') ?? '', /^attachment;/i);
    assert.equal(await dlFileRes.text(), 'KYC Identity Proof Summary');

    // Clean up test blockstore file
    const acctBlockFile = path.join(config.ipfsBlockstoreDir, path.basename(acctUpload.document.cid));
    if (fs.existsSync(acctBlockFile)) {
      fs.writeFileSync(acctBlockFile, Buffer.from('TAMPERED_KYC_BYTES', 'utf8'));
      const tamperedFileRes = await fetch(
        `${srv.baseUrl}/api/documents/${acctUpload.document.cid}/file`,
        { headers: { Authorization: `Bearer ${borrowerOtpAuth.token}` } }
      );
      assert.equal(tamperedFileRes.status, 409);
      assert.equal(((await tamperedFileRes.json()) as { error: string }).error, 'INTEGRITY_MISMATCH');
      fs.rmSync(acctBlockFile, { force: true });
    }

    // 5. Username + password login works (and wrong password fails with 401)
    const badPwRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rohan.kulkarni', password: 'WrongPassword' }),
    });
    assert.equal(badPwRes.status, 401);

    const pwLoginRes = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rohan.kulkarni', password: 'StrongPassword#1' }),
    });
    assert.equal(pwLoginRes.status, 200);
    const pwBody = (await pwLoginRes.json()) as { token: string; user: { id: string; username: string } };
    assert.equal(pwBody.user.username, 'rohan.kulkarni');

    // 6. Admin accounts RBAC & revocation enforcement
    const admin = (await loginDemoUser(srv.baseUrl, '9855555552', 'ADMIN', 'Vikram Deshmukh')).auth;

    const borrowerAdminCheck = await fetch(`${srv.baseUrl}/api/admin/accounts`, {
      headers: { Authorization: `Bearer ${pwBody.token}` },
    });
    assert.equal(borrowerAdminCheck.status, 403);

    const accountsRes = await fetch(`${srv.baseUrl}/api/admin/accounts`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    assert.equal(accountsRes.status, 200);
    const accountsBody = (await accountsRes.json()) as {
      accounts: Array<{ id: string; signInMethod: string; accountStatus: string; maskedPan?: string }>;
    };
    const rohanAcct = accountsBody.accounts.find((a) => a.id === pwBody.user.id);
    assert.ok(rohanAcct);
    assert.equal(rohanAcct.signInMethod, 'Password + OTP');
    assert.equal(rohanAcct.accountStatus, 'ACTIVE');
    assert.equal(rohanAcct.maskedPan, 'XXXXX1234K');

    // Self-deactivation blocked
    const selfRevoke = await fetch(`${srv.baseUrl}/api/admin/accounts/${admin.user.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify({ status: 'REVOKED' }),
    });
    assert.equal(selfRevoke.status, 400);

    // Revoke borrower -> existing token + password login + OTP login return 403 ACCOUNT_REVOKED
    const revokeRes = await fetch(`${srv.baseUrl}/api/admin/accounts/${pwBody.user.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify({ status: 'REVOKED' }),
    });
    assert.equal(revokeRes.status, 200);

    const revokedMe = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${pwBody.token}` },
    });
    assert.equal(revokedMe.status, 403);
    assert.equal(((await revokedMe.json()) as { error: string }).error, 'ACCOUNT_REVOKED');

    const revokedLogin = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'rohan.kulkarni', password: 'StrongPassword#1' }),
    });
    assert.equal(revokedLogin.status, 403);
    assert.equal(((await revokedLogin.json()) as { error: string }).error, 'ACCOUNT_REVOKED');

    // Reactivate borrower -> access restored
    const reactivateRes = await fetch(`${srv.baseUrl}/api/admin/accounts/${pwBody.user.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${admin.token}`,
      },
      body: JSON.stringify({ status: 'ACTIVE' }),
    });
    assert.equal(reactivateRes.status, 200);

    const restoredMe = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${pwBody.token}` },
    });
    assert.equal(restoredMe.status, 200);

    // Verify plaintext PAN is NOT stored in SQLite file
    const dbFileBytes = fs.readFileSync(path.join(srv.tmpDir, 'test.db')).toString('latin1');
    assert.equal(dbFileBytes.includes('ABCPK1234K'), false);
    assert.equal(dbFileBytes.includes('ABCPS1234K'), false);
    assert.equal(dbFileBytes.includes('StrongPassword#1'), false);
  } finally {
    await srv.close();
  }
});

test('Unit: AndroidGatewaySmsProvider Basic Auth, /messages -> /message 404 fallback, and local fallback', async () => {
  assert.equal(normalizeIndianE164('9876543210'), '+919876543210');
  assert.equal(normalizeIndianE164('+91 98765-43210'), '+919876543210');
  assert.equal(normalizeIndianE164('09876543210'), '+919876543210');

  const selected = getSmsProvider({
    otpProvider: 'local',
    smsProvider: 'android_gateway',
    androidSmsUrl: 'http://192.168.1.50:8080',
    androidSmsUser: 'sms',
    androidSmsPassword: 'secret',
    twilioAccountSid: '',
    twilioAuthToken: '',
    twilioFrom: '',
    kycProvider: 'local',
    kycApiBaseUrl: '',
    kycApiKey: '',
    kycApiSecret: '',
  });
  assert.equal(selected.name, 'android-sms-gateway');

  const origFetch = globalThis.fetch;
  try {
    const calls: Array<{ url: string; auth: string | null; body: unknown }> = [];

    // 1. /messages succeeds with Basic Auth and normalized +91 payload
    globalThis.fetch = (async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        auth: headers.get('Authorization'),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(JSON.stringify({ id: 'msg_1' }), { status: 202 });
    }) as typeof fetch;

    const gw = new AndroidGatewaySmsProvider({
      baseUrl: 'http://192.168.1.50:8080/',
      username: 'sms',
      password: 'secret',
    });
    const okRes = await gw.sendOtp('9876543210', '482910');
    assert.equal(okRes.sent, true);
    assert.equal(okRes.provider, 'android-sms-gateway');
    assert.equal(okRes.phoneNumber, '9876543210');
    assert.equal(okRes.demoOtp, undefined);
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.url, 'http://192.168.1.50:8080/messages');
    assert.equal(
      calls[0]?.auth,
      `Basic ${Buffer.from('sms:secret', 'utf8').toString('base64')}`
    );
    assert.deepEqual(calls[0]?.body, {
      textMessage: { text: 'Your MitraLoan OTP is 482910. Valid for 5 minutes.' },
      phoneNumbers: ['+919876543210'],
    });

    // 2. 404 on /messages falls back to /message
    calls.length = 0;
    globalThis.fetch = (async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      calls.push({ url, auth: null, body: null });
      if (url.endsWith('/messages')) {
        return new Response('Not Found', { status: 404 });
      }
      return new Response(JSON.stringify({ id: 'msg_2' }), { status: 202 });
    }) as typeof fetch;

    const fallbackEndpointRes = await gw.sendOtp('9876543210', '112233');
    assert.equal(fallbackEndpointRes.sent, true);
    assert.equal(fallbackEndpointRes.provider, 'android-sms-gateway');
    assert.deepEqual(
      calls.map((c) => c.url),
      ['http://192.168.1.50:8080/messages', 'http://192.168.1.50:8080/message']
    );

    // 3. Unreachable gateway falls back cleanly to local OTP adapter
    globalThis.fetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;

    const offlineRes = await gw.sendOtp('9876543210', '778899');
    assert.equal(offlineRes.sent, true);
    assert.equal(offlineRes.provider, 'simulated-local-sms');
    assert.equal(offlineRes.demoOtp, '778899');
  } finally {
    globalThis.fetch = origFetch;
  }
});
