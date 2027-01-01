// The activity list as a file for a spreadsheet.

import { formatUnits } from "viem";
import type { Row } from "./model/view.ts";

/** Names come from other people. A cell starting with = + - @ could run as a formula, so it gets a quote in front. */
const cell = (s: string) => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;

export const toCsv = (rows: Row[]): string =>
  [["When (UTC)", "What", "Details", "Amount", "Token", "Transaction"], ...rows.map((r) => [new Date(r.at).toISOString().slice(0, 16).replace("T", " "), r.what, r.detail, r.amount === undefined ? "" : formatUnits(r.amount, 18), r.token ?? "", r.tx ?? ""])]
    .map((line) => line.map(cell).join(",")).join("\r\n");

export function exportCsv(rows: Row[]): void {
  const url = URL.createObjectURL(new Blob(["\ufeff", toCsv(rows)], { type: "text/csv" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: "scrip-activity.csv" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
