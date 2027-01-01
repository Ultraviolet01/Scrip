// What the browser sends to have Claude read an invoice, and what the server accepts.

export const IMAGES = ["image/png", "image/jpeg", "image/webp"] as const;
export const MAX_TEXT = 30_000;
/** As base64, so about 4.5 MB of file. */
export const MAX_FILE = 6_000_000;

/** An invoice's text without its Pay Addresses, or the file itself when it has no text. */
export type ReadRequest = { text: string } | { type: "application/pdf" | (typeof IMAGES)[number]; data: string };

export function checkReadRequest(v: unknown): ReadRequest {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof r["text"] === "string") {
    if (!r["text"].trim() || r["text"].length > MAX_TEXT) throw new Error("the invoice is empty or too long");
    return { text: r["text"] };
  }
  const type = ["application/pdf", ...IMAGES].find((t) => t === r["type"]) as "application/pdf" | undefined;
  if (!type) throw new Error("send a PDF, PNG, JPEG or WebP file");
  if (typeof r["data"] !== "string" || !r["data"] || r["data"].length > MAX_FILE || !/^[A-Za-z0-9+/]+={0,2}$/.test(r["data"])) throw new Error("the file is empty or too large");
  return { type, data: r["data"] };
}
