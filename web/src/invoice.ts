// Opens an invoice in this browser. Nothing leaves it here: only `forClaude` prepares something to
// send, and only after the owner clicked.

import { maskPayAddresses } from "@scrip/core";
import { MAX_PAGES, pdfText } from "./model/pdf-text.ts";
import { MAX_FILE, MAX_TEXT, type ReadRequest } from "./model/read.ts";

const MAX_BYTES = 15_000_000;
const LONG_SIDE = 2000;

export interface Opened {
  name: string;
  /** Empty for a photo or a scan. */
  text: string;
  /** Said to the owner when not all of it was read. */
  partly?: string;
  forClaude(): Promise<ReadRequest>;
}

type Kind = "pdf" | "image" | "text";

/** By what is in the file, not by its name. */
function kindOf(head: Uint8Array, type: string): Kind | undefined {
  const start = String.fromCharCode(...head);
  if (start.includes("%PDF-")) return "pdf";
  if (start.startsWith("\x89PNG") || start.startsWith("\xff\xd8\xff") || (start.startsWith("RIFF") && start.slice(8, 12) === "WEBP")) return "image";
  return type.startsWith("text/") ? "text" : undefined;
}

export function fromText(name: string, full: string): Opened {
  const text = full.slice(0, MAX_TEXT);
  return {
    name, text,
    ...(full.length > MAX_TEXT ? { partly: "It is very long, so Scrip read and checked only the first part." } : {}),
    forClaude: async () => ({ text: maskPayAddresses(text) }),
  };
}

export async function openInvoice(file: File): Promise<Opened> {
  if (!file.size) throw new Error("That file is empty.");
  if (file.size > MAX_BYTES) throw new Error("That file is over 15 MB. Save a smaller copy and try again.");
  const kind = kindOf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()), file.type);
  if (kind === "text") return fromText(file.name, await file.text());
  if (kind === "image") return { name: file.name, text: "", forClaude: () => smaller(file) };
  if (kind !== "pdf") throw new Error("Scrip reads PDF, PNG, JPEG and WebP files.");

  const [lib, { default: worker }] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = worker;
  const { text, pages } = await pdfText(lib.getDocument, new Uint8Array(await file.arrayBuffer())).catch((e: unknown) => {
    throw new Error(e instanceof lib.PasswordException ? "That PDF is locked with a password. Save a copy without one." : e instanceof lib.InvalidPDFException ? "That PDF is damaged and cannot be opened." : "Your browser could not open that PDF. Update it, or paste the bill as text below.");
  });
  if (text.length >= 20) {
    const opened = fromText(file.name, text);
    return pages > MAX_PAGES ? { ...opened, partly: `It has ${pages} pages, so Scrip read and checked only the first ${MAX_PAGES}.` } : opened;
  }
  return {
    name: file.name, text: "",
    forClaude: async () => {
      const data = await base64(file);
      if (data.length > MAX_FILE) throw new Error("This scan is too large to send. Save a smaller copy and try again.");
      return { type: "application/pdf", data };
    },
  };
}

const base64 = async (file: Blob): Promise<string> => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 32_768) s += String.fromCharCode(...bytes.subarray(i, i + 32_768));
  return btoa(s);
};

/** A photo redrawn at a readable size. This also leaves out where and when it was taken. */
async function smaller(file: File): Promise<ReadRequest> {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("That picture is damaged and cannot be opened.");
  });
  const scale = Math.min(1, LONG_SIDE / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
  const draw = canvas.getContext("2d")!;
  draw.fillStyle = "#fff";
  draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.88));
  if (!blob) throw new Error("That picture could not be prepared.");
  return { type: "image/jpeg", data: await base64(blob) };
}
