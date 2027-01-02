// Starts AnomaPay's SDK outside a browser.

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { initSdk } from "@anomaorg/anoma-app-sdk";

let started: Promise<void> | undefined;

/**
 * Loads the SDK's WebAssembly. It fetches a file: URL, which Node's fetch
 * refuses, so those reads are served from disk while it starts. A cloud without
 * a disk hands over the compiled module instead, which the SDK takes as it is.
 */
export function startSdk(compiled?: object): Promise<void> {
  return (started ??= (async () => {
    const real = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (!url.startsWith("file:")) return real(input, init);
      if (compiled) return compiled as Response;
      return new Response(await readFile(fileURLToPath(url)), { headers: { "content-type": "application/wasm" } });
    };
    try {
      await initSdk();
    } finally {
      globalThis.fetch = real;
    }
  })());
}
