import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canonicalStringify,
  type DemoUser,
  type VerifiableCredential,
  type VerifiableCredentialSubject,
} from '@mitraloan/shared';
import { REPO_ROOT } from '../config.js';

const ISSUER_DID = 'did:mitraloan:issuer:mitraloan-trust-authority';
const VERIFICATION_METHOD = `${ISSUER_DID}#ed25519-key-1`;
const KEY_FILE = path.resolve(REPO_ROOT, './data/issuer-ed25519.json');

interface PersistedKeypair {
  publicKeyPem: string;
  privateKeyPem: string;
}

let cachedKeys: PersistedKeypair | null = null;

function getIssuerKeys(): PersistedKeypair {
  if (cachedKeys) return cachedKeys;

  if (fs.existsSync(KEY_FILE)) {
    cachedKeys = JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) as PersistedKeypair;
    return cachedKeys;
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  cachedKeys = { publicKeyPem: publicKey, privateKeyPem: privateKey };
  fs.writeFileSync(KEY_FILE, JSON.stringify(cachedKeys, null, 2));
  return cachedKeys;
}

export function issueVerifiableCredential(
  user: Pick<DemoUser, 'did' | 'role' | 'phoneNumber' | 'kycStatus' | 'syntheticPanRef' | 'evmAddress'>
): VerifiableCredential {
  const { privateKeyPem } = getIssuerKeys();
  const issuanceDate = new Date().toISOString();
  const credentialSubject: VerifiableCredentialSubject = {
    id: user.did,
    role: user.role,
    phoneNumber: user.phoneNumber,
    kycStatus: user.kycStatus,
    syntheticPanRef: user.syntheticPanRef,
    evmAddress: user.evmAddress,
  };

  const unsignedDoc = {
    '@context': ['https://www.w3.org/2018/credentials/v1'],
    id: `urn:uuid:${crypto.randomUUID()}`,
    type: ['VerifiableCredential', 'MitraLoanParticipantCredential'],
    issuer: ISSUER_DID,
    issuanceDate,
    credentialSubject,
  };

  const payloadBytes = Buffer.from(canonicalStringify(unsignedDoc), 'utf8');
  const signature = crypto.sign(null, payloadBytes, privateKeyPem).toString('base64url');

  return {
    ...unsignedDoc,
    proof: {
      type: 'Ed25519Signature2020',
      created: issuanceDate,
      verificationMethod: VERIFICATION_METHOD,
      proofPurpose: 'assertionMethod',
      proofValue: signature,
    },
  };
}

export function verifyVerifiableCredential(vc: VerifiableCredential): {
  valid: boolean;
  issuer: string;
  subjectDid: string;
  role: VerifiableCredentialSubject['role'];
  reason?: string;
} {
  try {
    if (
      !vc ||
      !Array.isArray(vc['@context']) ||
      !vc.id ||
      !Array.isArray(vc.type) ||
      !vc.issuanceDate ||
      !vc.credentialSubject ||
      !vc.proof?.proofValue
    ) {
      return {
        valid: false,
        issuer: vc?.issuer ?? 'unknown',
        subjectDid: vc?.credentialSubject?.id ?? 'unknown',
        role: vc?.credentialSubject?.role ?? 'BORROWER',
        reason: 'Missing required Verifiable Credential fields',
      };
    }

    if (vc.issuer !== ISSUER_DID) {
      return {
        valid: false,
        issuer: vc.issuer,
        subjectDid: vc.credentialSubject.id,
        role: vc.credentialSubject.role,
        reason: `Untrusted VC issuer: ${vc.issuer}`,
      };
    }

    if (vc.proof.type !== 'Ed25519Signature2020') {
      return {
        valid: false,
        issuer: vc.issuer,
        subjectDid: vc.credentialSubject.id,
        role: vc.credentialSubject.role,
        reason: `Unsupported proof type: ${vc.proof.type}`,
      };
    }

    if (vc.expirationDate && Date.parse(vc.expirationDate) < Date.now()) {
      return {
        valid: false,
        issuer: vc.issuer,
        subjectDid: vc.credentialSubject.id,
        role: vc.credentialSubject.role,
        reason: 'Verifiable Credential has expired',
      };
    }

    const { publicKeyPem } = getIssuerKeys();
    const unsignedDoc = {
      '@context': vc['@context'],
      id: vc.id,
      type: vc.type,
      issuer: vc.issuer,
      issuanceDate: vc.issuanceDate,
      ...(vc.expirationDate ? { expirationDate: vc.expirationDate } : {}),
      credentialSubject: vc.credentialSubject,
    };

    const payloadBytes = Buffer.from(canonicalStringify(unsignedDoc), 'utf8');
    const sigBytes = Buffer.from(vc.proof.proofValue, 'base64url');
    const valid = sigBytes.length === 64 && crypto.verify(null, payloadBytes, publicKeyPem, sigBytes);

    return {
      valid,
      issuer: vc.issuer,
      subjectDid: vc.credentialSubject.id,
      role: vc.credentialSubject.role,
      ...(valid ? {} : { reason: 'Ed25519 signature verification failed' }),
    };
  } catch (err) {
    return {
      valid: false,
      issuer: vc?.issuer ?? 'unknown',
      subjectDid: vc?.credentialSubject?.id ?? 'unknown',
      role: vc?.credentialSubject?.role ?? 'BORROWER',
      reason: err instanceof Error ? err.message : 'Malformed Verifiable Credential',
    };
  }
}
