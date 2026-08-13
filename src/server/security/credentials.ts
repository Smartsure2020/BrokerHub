import crypto from 'crypto';

const PASSWORD_KEY_LENGTH = 64;
const PASSWORD_PREFIX = 'scrypt';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, PASSWORD_KEY_LENGTH);
  return `${PASSWORD_PREFIX}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export function verifyPassword(password: unknown, encodedHash?: string): boolean {
  if (typeof password !== 'string' || !encodedHash) return false;
  const [prefix, saltValue, hashValue] = encodedHash.split('$');
  if (prefix !== PASSWORD_PREFIX || !saltValue || !hashValue) return false;
  try {
    const expected = Buffer.from(hashValue, 'base64url');
    const actual = crypto.scryptSync(password, Buffer.from(saltValue, 'base64url'), expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function hashOpaqueToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('base64url');
}

export function verifyOpaqueToken(token: unknown, expectedHash?: string): boolean {
  if (typeof token !== 'string' || !expectedHash) return false;
  const actual = Buffer.from(hashOpaqueToken(token));
  const expected = Buffer.from(expectedHash);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function secretMatches(supplied: unknown, configured?: string): boolean {
  if (typeof supplied !== 'string' || !configured) return false;
  const actual = Buffer.from(supplied);
  const expected = Buffer.from(configured);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function passwordPolicyError(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 12) return 'Password must be at least 12 characters long.';
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include uppercase, lowercase, number and special characters.';
  }
  return null;
}
