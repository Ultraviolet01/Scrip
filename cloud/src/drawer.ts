// Keeps the sealed records in the object's own storage.
//
// Cloudflare stores a change before anything leaves the object, calls to AnomaPay included, so a
// payment is always written down before it is sent. And it runs only one copy of the object.

import type { Storage } from "cloudflare:workers";
import type { Drawer } from "@scrip/agent";

/** One row may hold 2 MB. */
const PART = 1_000_000;

export function cloudDrawer(storage: Storage): Drawer {
  const { sql } = storage;
  sql.exec("CREATE TABLE IF NOT EXISTS sealed (part INTEGER PRIMARY KEY, bytes BLOB NOT NULL)");
  return {
    read() {
      const parts = [...sql.exec("SELECT bytes FROM sealed ORDER BY part")].map((r) => Buffer.from(r["bytes"] as ArrayBuffer));
      return parts.length ? Buffer.concat(parts) : undefined;
    },
    write(sealed) {
      const parts = Math.ceil(sealed.length / PART);
      for (let i = 0; i < parts; i++) sql.exec("INSERT INTO sealed (part, bytes) VALUES (?, ?) ON CONFLICT (part) DO UPDATE SET bytes = excluded.bytes", i, sealed.slice(i * PART, (i + 1) * PART));
      sql.exec("DELETE FROM sealed WHERE part >= ?", parts);
    },
    step: (work) => storage.transactionSync(work),
    becomeRunner() {},
    close() {},
  };
}
