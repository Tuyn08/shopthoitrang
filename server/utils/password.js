const crypto = require('crypto');

const HASH_PREFIX = 'scrypt$';
const KEY_LEN = 64;

function isHashed(stored) {
  return typeof stored === 'string' && stored.startsWith(HASH_PREFIX);
}

function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, KEY_LEN).toString('hex');
  return `${HASH_PREFIX}${salt}$${derived}`;
}

function verifyPassword(plainPassword, stored) {
  if (!stored || typeof plainPassword !== 'string') return false;

  if (isHashed(stored)) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, originalHex] = parts;
    const derivedBuf = crypto.scryptSync(plainPassword, salt, KEY_LEN);
    const originalBuf = Buffer.from(originalHex, 'hex');
    if (derivedBuf.length !== originalBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, originalBuf);
  }

  // Legacy plaintext compatibility (upgraded to hash on login / init)
  const a = Buffer.from(plainPassword);
  const b = Buffer.from(String(stored));
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = { hashPassword, verifyPassword, isHashed };
