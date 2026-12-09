// Account recovery codes. The app has no passwords, so these single-use codes are the way back
// in when someone no longer has access to their email. They are shown once, stored only as
// salted hashes, and a new set replaces the old one.
import { sha256Hex } from './security.mjs';

export const RECOVERY_CODE_COUNT = 8;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0, 1, I, L or O to avoid misreading
const CODE_LENGTH = 10;

export function normalizeRecoveryCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// XXXXX-XXXXX from a 31-letter alphabet: about 49 bits, drawn without modulo bias.
export function generateRecoveryCode() {
  const limit = Math.floor(256 / ALPHABET.length) * ALPHABET.length;
  const chars = [];
  while (chars.length < CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      if (byte < limit && chars.length < CODE_LENGTH) chars.push(ALPHABET[byte % ALPHABET.length]);
    }
  }
  return chars.slice(0, 5).join('') + '-' + chars.slice(5).join('');
}

export function hashRecoveryCode(salt, code) {
  return sha256Hex('recovery:' + salt + ':' + normalizeRecoveryCode(code));
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

// Replaces any existing set and returns the new codes in plain text, once.
export async function issueRecoveryCodes(env, userId) {
  await env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(userId).run();
  const now = new Date().toISOString();
  const codes = [];
  for (let index = 0; index < RECOVERY_CODE_COUNT; index += 1) {
    const code = generateRecoveryCode();
    const salt = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO recovery_codes (id, user_id, salt, code_hash, used_at, created_at) VALUES (?, ?, ?, ?, NULL, ?)')
      .bind(crypto.randomUUID(), userId, salt, await hashRecoveryCode(salt, code), now).run();
    codes.push(code);
  }
  return codes;
}

export async function countRecoveryCodes(env, userId) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').bind(userId).first();
  return Number(row?.n ?? 0);
}

// True only if the code matches an unused code of this user; it is spent atomically.
export async function consumeRecoveryCode(env, userId, input) {
  const normalized = normalizeRecoveryCode(input);
  if (normalized.length !== CODE_LENGTH) return false;
  const { results } = await env.DB.prepare('SELECT id, salt, code_hash FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').bind(userId).all();
  let matchId = null;
  for (const row of results) {
    if (safeEqual(await hashRecoveryCode(row.salt, normalized), row.code_hash)) matchId = row.id;
  }
  if (!matchId) return false;
  const spent = await env.DB.prepare('UPDATE recovery_codes SET used_at = ? WHERE id = ? AND used_at IS NULL').bind(new Date().toISOString(), matchId).run();
  return spent.meta?.changes === 1;
}
