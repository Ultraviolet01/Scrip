// AnomaPay Pay Addresses, checked without AnomaPay's SDK so the dashboard can do it in a
// browser. A test in `anoma/` compares this with the SDK's own check.

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** Three public keys of 33 bytes and a 32-byte commitment, before the 4-byte checksum. */
export const PAY_KEYS_BYTES = 131;

function crc32(bytes: Uint8Array): number {
  let crc = ~0;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

/** The Pay Address of these keys. */
export function payAddress(keys: Uint8Array): string {
  const crc = crc32(keys);
  const all = [...keys, crc >>> 24, (crc >>> 16) & 255, (crc >>> 8) & 255, crc & 255];
  let n = 0n;
  for (const b of all) n = n * 256n + BigInt(b);
  let out = "";
  for (; n > 0n; n /= 58n) out = ALPHABET[Number(n % 58n)] + out;
  for (const b of all) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

/** Whether this is a complete Pay Address with a correct checksum: a mistyped one is not. */
export function isPayAddress(text: string): boolean {
  if (text.length < PAY_KEYS_BYTES || text.length > 200) return false;
  let n = 0n;
  for (const c of text) {
    const digit = ALPHABET.indexOf(c);
    if (digit < 0) return false;
    n = n * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; n > 0n; n /= 256n) bytes.unshift(Number(n % 256n));
  for (const c of text) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return bytes.length === PAY_KEYS_BYTES + 4 && payAddress(Uint8Array.from(bytes.slice(0, PAY_KEYS_BYTES))) === text;
}
