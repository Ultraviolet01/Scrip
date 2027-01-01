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

/** Every complete Pay Address in the text, also when it is broken over several lines. The checksum makes a misread one fail. */
export function findPayAddresses(text: string): string[] {
  const parts = [...text.matchAll(/[1-9A-HJ-NP-Za-km-z]+/g)].map((m) => ({ text: m[0], at: m.index, end: m.index + m[0].length }));
  const out = new Set<string>();
  for (let i = 0; i < parts.length; i++) {
    let joined = "";
    for (let j = i; j < parts.length && joined.length <= 200; j++) {
      const p = parts[j]!;
      if (j > i && (/\S/.test(text.slice(parts[j - 1]!.end, p.at)) || parts[j - 1]!.text.length < 16)) break;
      joined += p.text;
      if (isPayAddress(joined)) out.add(joined);
    }
  }
  return [...out];
}

/** The text without its Pay Addresses, for showing to anyone who does not need to know who is paid. */
export function maskPayAddresses(text: string): string {
  for (const a of findPayAddresses(text)) text = text.replace(new RegExp([...a].join("\\s*")), "[Pay Address]");
  return text;
}
