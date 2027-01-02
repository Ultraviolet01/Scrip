// Starts the dashboard and the agent side by side on one machine, because they share one file of records.
//
// If the agent stops, it is started again and the dashboard stays up to tell the owner. If the
// dashboard stops, everything does, and the host starts it afresh.

import { spawn, type ChildProcess } from "node:child_process";
import { chownSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { agentMode, type Mode } from "@scrip/agent/mode";

const AGAIN_MS = 60_000;
let mode: Mode;
try {
  mode = agentMode(process.env["SCRIP_AGENT"]);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

// A new disk belongs to root. Hand it to an ordinary user and become that user: nothing here needs more.
const data = dirname(process.env["SCRIP_DB"] ?? "scrip.db");
mkdirSync(data, { recursive: true });
if (process.getuid!() === 0) {
  const id = 1000; // "node" in the image
  for (const path of [data, ...readdirSync(data).filter((f) => f.startsWith("scrip.db")).map((f) => join(data, f))]) chownSync(path, id, id);
  process.setgroups!([id]);
  process.setgid!(id);
  process.setuid!(id);
}

const quiet = ["--disable-warning=ExperimentalWarning", "--disable-warning=DEP0151"];
const run = (file: string, ...args: string[]) => spawn(process.execPath, [...quiet, join(import.meta.dirname, "../..", file), ...args], { stdio: "inherit" });

let stopping = false;
let agent: ChildProcess | undefined;
const dashboard = run("web/server/main.ts");

function startAgent(): void {
  if (stopping) return;
  agent = run("agent/src/cli.ts", "run", ...(mode === "live" ? ["--live"] : []));
  agent.on("close", () => {
    agent = undefined;
    if (stopping) return;
    console.error("the agent stopped and is started again in a minute");
    setTimeout(startAgent, AGAIN_MS).unref();
  });
}

function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  dashboard.kill("SIGTERM");
  agent?.kill("SIGTERM"); // it finishes its round first
}

dashboard.on("close", (code) => stop(code || 1));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => stop(0));
console.log(`the agent is ${{ off: "off: set SCRIP_AGENT to preview or live", preview: "on preview: it sends nothing", live: "live" }[mode]}`);
if (mode !== "off") startAgent();
