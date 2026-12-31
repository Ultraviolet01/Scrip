// Runs the Foundry binary npm installed. The package's own wrapper (1.7.1) exits 0
// even when tests fail, and `npx forge` can fetch an unrelated package of that name.

import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const exe = process.platform === "win32" ? "forge.exe" : "forge";
const arch = process.arch === "x64" ? "amd64" : process.arch;
const bin = createRequire(import.meta.url).resolve(`@foundry-rs/forge-${process.platform}-${arch}/bin/${exe}`);
const run = spawnSync(bin, process.argv.slice(2), { stdio: "inherit" });
if (run.error) console.error(run.error.message);
process.exit(run.status ?? 1);
