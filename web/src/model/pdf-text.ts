// The text of a PDF, line by line, with a tab where cells stand apart.

import type { getDocument } from "pdfjs-dist";

export const MAX_PAGES = 20;

interface Piece { str: string; x: number; y: number; width: number; size: number }

/** `open` comes from pdf.js: the browser and the tests load it differently. */
export async function pdfText(open: typeof getDocument, data: Uint8Array): Promise<{ text: string; pages: number }> {
  const task = open({ data, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES); n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      const pieces: Piece[] = [];
      for (const i of items) {
        if (!("str" in i) || !i.str.trim()) continue;
        const [, , c, d, x, y] = i.transform as [number, number, number, number, number, number];
        pieces.push({ str: i.str, x, y, width: i.width, size: Math.hypot(c, d) || i.height || 10 });
      }
      pages.push(lines(pieces));
    }
    return { text: pages.join("\n").trim(), pages: pdf.numPages };
  } finally {
    await task.destroy();
  }
}

function lines(pieces: Piece[]): string {
  const rows: Piece[][] = [];
  for (const p of pieces.sort((a, b) => b.y - a.y)) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0]!.y - p.y) < Math.min(row[0]!.size, p.size) * 0.5) row.push(p);
    else rows.push([p]);
  }
  return rows.map((row) => {
    let line = "", end = 0;
    for (const p of row.sort((a, b) => a.x - b.x)) {
      const gap = p.x - end;
      line += `${!line ? "" : gap > p.size * 1.5 ? "\t" : gap > p.size * 0.15 ? " " : ""}${p.str}`;
      end = p.x + p.width;
    }
    return line;
  }).join("\n");
}
