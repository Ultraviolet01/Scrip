// The few parts of Cloudflare's runtime used here. Its full types clash with Node's.

declare module "cloudflare:workers" {
  export interface Storage {
    sql: { exec(query: string, ...values: unknown[]): Iterable<Record<string, unknown>> };
    transactionSync<T>(work: () => T): T;
  }
  export class DurableObject<E> {
    protected readonly ctx: { storage: Storage };
    protected readonly env: E;
    constructor(ctx: { storage: Storage }, env: E);
  }
}

declare module "cloudflare:node" {
  /** Passes a request to the node:http server that listens on this port inside the worker. */
  export function handleAsNodeRequest(port: number, request: Request): Promise<Response>;
}

declare module "*.wasm" {
  const compiled: object;
  export default compiled;
}
