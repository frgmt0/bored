/**
 * The tracker HTTP client. Every read sends `Accept: application/json` so the
 * server hands back JSON rather than the SPA shell (the two share paths — a
 * browser navigating to /tickets/%2312 gets HTML, this client gets data).
 * Mutations reconcile from the server's response; a non-2xx surfaces its
 * {error} as a thrown ApiError the callers turn into a toast.
 */
import type { RunEvent, Ticket, TicketStatus } from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const JSON_HEADERS = { accept: "application/json" };

async function parse<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, (data["error"] as string) ?? `request failed (${res.status})`);
  }
  return data as T;
}

/** Refs are URL-encoded: "#3.1" → %233.1. */
export const encodeRef = (ref: string) => encodeURIComponent(ref);

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  return parse<T>(await fetch(path, { headers: JSON_HEADERS, ...(signal ? { signal } : {}) }));
}

async function post<T>(path: string, body?: unknown): Promise<T> {
  return parse<T>(
    await fetch(path, {
      method: "POST",
      headers: { ...JSON_HEADERS, "content-type": "application/json" },
      body: JSON.stringify(body ?? {}),
    }),
  );
}

export const api = {
  board: (signal?: AbortSignal) =>
    get<{ tickets: Ticket[] }>("/tickets", signal).then((d) => d.tickets),
  ticket: (ref: string, signal?: AbortSignal) =>
    get<TicketStatus>(`/tickets/${encodeRef(ref)}`, signal),
  events: (ref: string, tail = 200, signal?: AbortSignal) =>
    get<{ events: RunEvent[] }>(`/tickets/${encodeRef(ref)}/events?tail=${tail}`, signal).then(
      (d) => d.events,
    ),
  journal: (ref: string, tail = 400, signal?: AbortSignal) =>
    get<{ journal: string[] }>(`/tickets/${encodeRef(ref)}/journal?tail=${tail}`, signal).then(
      (d) => d.journal,
    ),

  staff: (ref: string) => post<{ ticket: Ticket }>(`/tickets/${encodeRef(ref)}/staff`),
  nudge: (ref: string, text: string, node?: string, mode?: "enqueue" | "interrupt") =>
    post<{ receipt: string; steerId?: string }>(`/tickets/${encodeRef(ref)}/nudge`, {
      text,
      ...(node ? { node } : {}),
      ...(mode ? { mode } : {}),
    }),
  pause: (ref: string) => post<{ ticket: Ticket }>(`/tickets/${encodeRef(ref)}/pause`),
  resume: (ref: string, grant?: Record<string, unknown>) =>
    post<{ ticket: Ticket }>(`/tickets/${encodeRef(ref)}/resume`, grant ?? {}),
  gate: (ref: string, node: string, verdict: "pass" | "fail", note?: string) =>
    post<{ ticket: Ticket }>(`/tickets/${encodeRef(ref)}/gate`, {
      node,
      verdict,
      ...(note ? { note } : {}),
    }),
  cancel: (ref: string, reason?: string) =>
    post<{ ticket: Ticket }>(`/tickets/${encodeRef(ref)}/cancel`, reason ? { reason } : {}),
};

export interface BoardConfig {
  readOnly: boolean;
}

export function boardConfig(): BoardConfig {
  const injected = (globalThis as { __BORED__?: BoardConfig }).__BORED__;
  return { readOnly: injected?.readOnly ?? false };
}
