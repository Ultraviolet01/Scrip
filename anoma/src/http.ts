// One small JSON client for both of AnomaPay's services.

import type { z } from "zod";

export interface Service {
  url: string;
  /** Extra headers, such as an access key. */
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export class ServiceError extends Error {
  /** HTTP status, or undefined when no answer arrived. */
  readonly status: number | undefined;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "ServiceError";
    this.status = status;
  }
}

/**
 * `name` is used in errors instead of the path, because the indexer's paths
 * contain a private key. For the same reason redirects are not followed.
 */
export async function request<T>(service: Service, name: string, schema: z.ZodType<T>, path: string, body?: unknown): Promise<T> {
  let response: Response;
  let text: string;
  try {
    response = await fetch(service.url.replace(/\/+$/, "") + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...service.headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      redirect: "error",
      signal: AbortSignal.timeout(service.timeoutMs ?? 30_000),
      ...(body === undefined ? {} : { body: JSON.stringify(body, (_, v) => (typeof v === "bigint" ? v.toString() : v)) }),
    });
    text = await response.text();
  } catch {
    throw new ServiceError(`${name}: no answer`);
  }
  if (!response.ok) {
    // The reason helps, but a server may echo the path or the request, so long codes are cut.
    const reason = text.replace(/(0x)?[0-9a-fA-F]{32,}/g, "…").replace(/[A-Za-z0-9+/=_-]{40,}/g, "…").slice(0, 200).trim();
    throw new ServiceError(`${name}: refused with status ${response.status}${reason ? ` (${reason})` : ""}`, response.status);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ServiceError(`${name}: the answer is not JSON`, response.status);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    throw new ServiceError(`${name}: unexpected answer (${parsed.error.issues.map((i) => `${i.path.join(".") || "whole"}: ${i.code}`).slice(0, 3).join(", ")})`, response.status);
  }
  return parsed.data;
}
