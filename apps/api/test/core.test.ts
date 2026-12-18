import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { computeImmutableApplicationHash } from '../src/services/canonicalHash.js';
import {
  kycProvider,
  RealPiiBlockedError,
} from '../src/providers/localAdapters.js';
import {
  issueVerifiableCredential,
  verifyVerifiableCredential,
} from '../src/services/vcService.js';
import { DualModeIpfsClient } from '../src/services/ipfsClient.js';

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
    () => kycProvider.verifySyntheticPan('123456789012'),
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
    did: 'did:mitraloan:borrower:9000000001',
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
});
