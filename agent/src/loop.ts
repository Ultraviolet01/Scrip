// Keeps the agent working. One that quietly quits pays nobody.

import { setTimeout as sleep } from "node:timers/promises";

const AGAIN_MS = 60_000;

/**
 * Does `work` again and again, waiting as long as it says, until `stop`. Work that breaks off, for
 * example on a full disk, is tried again: nothing is sent before it is written down, so that is safe.
 */
export async function keepGoing(stop: AbortSignal, work: () => Promise<number>, again = AGAIN_MS, log: (line: string) => void = console.log): Promise<void> {
  while (!stop.aborted) {
    const wait = await work().catch((e) => {
      log(`this round broke off and is tried again: ${e instanceof Error ? e.message.split("\n")[0] : "failed"}`);
      return again;
    });
    await sleep(wait, undefined, { signal: stop }).catch(() => {});
  }
}
