import crypto from 'node:crypto';

export const STANDARD_PAN_REGEX = /^[A-Z]{3}[PCHABGJLFT][A-Z][0-9]{4}[A-Z]$/;

/**
 * Verifies India's 5th-character PAN rule:
 * - Multi-word name: 5th character must match first letter of the last name.
 * - Single-word name: 5th character must match first letter of that name.
 */
export function validatePanNameMatch(rawPan: string, applicantName: string): boolean {
  const pan = rawPan.trim().toUpperCase();
  if (!STANDARD_PAN_REGEX.test(pan)) return false;
  const tokens = applicantName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return false;
  const targetWord = tokens.length > 1 ? tokens[tokens.length - 1]! : tokens[0]!;
  return pan[4] === targetWord[0];
}

/**
 * Hashes a plaintext password using Node.js scryptSync with a random 16-byte salt.
 * Format: scrypt$<saltHex>$<derivedHex>
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Constant-time verification of a plaintext password against a stored scrypt hash.
 */
export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

/**
 * Masks a standard 10-character Indian PAN preserving only the last 4 digits and check letter
 * (e.g. ABCPS1234K -> XXXXX1234K). Never persists plaintext PAN.
 */
export function maskPanForAccount(rawPan: string): string {
  const normalized = rawPan.trim().toUpperCase();
  if (!STANDARD_PAN_REGEX.test(normalized)) {
    throw new Error('INVALID_PAN_FORMAT');
  }
  return `XXXXX${normalized.slice(5)}`;
}

/**
 * Computes a salted SHA-256 digest of a normalized PAN value.
 * Format: <saltHex>:<sha256Hex>
 */
export function hashPanSalted(rawPan: string): string {
  const normalized = rawPan.trim().toUpperCase();
  const salt = crypto.randomBytes(16).toString('hex');
  const digest = crypto
    .createHash('sha256')
    .update(`${salt}:${normalized}`, 'utf8')
    .digest('hex');
  return `${salt}:${digest}`;
}

/**
 * Validates that a YYYY-MM-DD date of birth represents a person who is at least 18 years old.
 */
export function isAtLeast18(dob: string, referenceDate = new Date()): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const birth = new Date(Date.UTC(year, month - 1, day));
  if (
    birth.getUTCFullYear() !== year ||
    birth.getUTCMonth() !== month - 1 ||
    birth.getUTCDate() !== day
  ) {
    return false;
  }

  let age = referenceDate.getUTCFullYear() - year;
  const refMonth = referenceDate.getUTCMonth() + 1;
  const refDay = referenceDate.getUTCDate();
  if (refMonth < month || (refMonth === month && refDay < day)) {
    age -= 1;
  }
  return age >= 18 && age <= 120;
}
