/* AIC Creator Platform: secrets at rest and one-time tokens. Web Crypto only, so the same code runs on Node
   (local) and on Cloudflare Workers.

   - encryptSecret / decryptSecret: AES-256-GCM with a random 96-bit IV per value. Each value records which key
     sealed it (the key's id), so rotating ENCRYPTION_KEY keeps older values readable through
     ENCRYPTION_KEY_PREVIOUS. The `context` (for example "amazon:refresh:<brandId>") is bound in as additional data:
     a value copied onto another row won't decrypt there.
   - newToken / hashToken: random tokens for invite links, reset links and API keys; only the SHA-256 hash is
     stored, and lookups go by the hash. */
import 'server-only';
import { env } from './env';

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}
function fromB64url(s: string): Uint8Array {
  return new Uint8Array(Buffer.from(s, 'base64url'));
}

async function sha256(data: string | Uint8Array): Promise<Uint8Array> {
  const bytes = typeof data === 'string' ? enc.encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
}

/** a random token with `bytes` of entropy, URL-safe */
export function newToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** the stored form of a token: hex SHA-256 (tokens are high-entropy, so no salt or slow hash is needed) */
export async function hashToken(token: string): Promise<string> {
  return Buffer.from(await sha256(token)).toString('hex');
}

/** compare two secrets in constant time (both are hashed first, so their lengths never leak) */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

type Key = { id: string; key: CryptoKey };
let keys: Promise<Key[]> | undefined;

async function loadKeys(): Promise<Key[]> {
  const raws = [env().ENCRYPTION_KEY, env().ENCRYPTION_KEY_PREVIOUS].filter(Boolean) as string[];
  return Promise.all(
    raws.map(async (raw) => {
      const bytes = new Uint8Array(Buffer.from(raw, 'base64'));
      const id = Buffer.from(await sha256(bytes))
        .toString('hex')
        .slice(0, 8);
      const key = await crypto.subtle.importKey('raw', bytes as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
      return { id, key };
    }),
  );
}
function getKeys(): Promise<Key[]> {
  keys ??= loadKeys();
  return keys;
}

/** "v1.<keyId>.<iv>.<ciphertext>" */
export async function encryptSecret(plaintext: string, context: string): Promise<string> {
  const [current] = await getKeys();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(context) },
    current.key,
    enc.encode(plaintext),
  );
  return ['v1', current.id, b64url(iv), b64url(new Uint8Array(sealed))].join('.');
}

export async function decryptSecret(value: string, context: string): Promise<string> {
  const [version, keyId, iv, data] = value.split('.');
  if (version !== 'v1' || !keyId || !iv || !data) throw new Error('Unreadable secret');
  const match = (await getKeys()).find((k) => k.id === keyId);
  if (!match) throw new Error('Secret was sealed with a key that is no longer configured');
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64url(iv) as BufferSource, additionalData: enc.encode(context) },
    match.key,
    fromB64url(data) as BufferSource,
  );
  return dec.decode(opened);
}

/** true when the value was sealed with an older key and should be re-encrypted */
export async function needsReseal(value: string): Promise<boolean> {
  const [current] = await getKeys();
  return value.split('.')[1] !== current.id;
}
