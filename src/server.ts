/**
 * The tracker API — the "store + API to drive it all" the review asked for.
 * A dependency-free node:http server over the Tracker: every mutation the
 * TypeScript API offers is reachable over HTTP, so nothing requires
 * importing the library to operate a board.
 *
 *   GET  /health
 *   GET  /tickets                      → all tickets (the board)
 *   POST /tickets                      → file (FileTicketInput body)
 *   GET  /tickets/:ref                 → TicketStatus (ticket + run + deps)
 *   POST /tickets/:ref/staff           → open the run for a todo ticket
 *   POST /tickets/:ref/nudge           → {text, node?, mode?: enqueue|interrupt}
 *   POST /tickets/:ref/pause
 *   POST /tickets/:ref/resume          → {grant?}
 *   POST /tickets/:ref/gate            → {node, verdict, note?}
 *   POST /tickets/:ref/cancel          → {reason?}
 *   GET  /tickets/:ref/events?tail=N   → run event log
 *   GET  /tickets/:ref/journal?tail=N  → human narrative
 *
 * Refs arrive URL-encoded ("#3.1" → %233.1). Errors are {error} with
 * 400/404/409. The server owns the engine tick cadence (≤30s, §6).
 *
 * Beyond the JSON API this can also serve the single-page board UI: when
 * `staticDir` is set, GET requests that ask for HTML (a browser navigating
 * to "/" or a shared "/tickets/%2312" link) are answered with the SPA shell,
 * while the very same paths still return JSON to programmatic callers (Accept
 * without text/html). `readOnly` turns the board into a public read-only view
 * — every mutating route answers 403 and the UI hides its action affordances.
 */
import * as http from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";
import type { AddressInfo } from "node:net";
import { Tracker } from "./tracker/tracker.js";

const TICKET_ROUTE = /^\/tickets\/([^/]+)(?:\/([a-z]+))?$/;

const READONLY_MESSAGE = "bored is in read-only mode; mutations are disabled";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
};

export interface TrackerServerOptions {
  /** engine tick cadence in ms; ≤30s keeps the §6 announce invariant */
  tickMs?: number;
  /** built SPA directory; when set, HTML navigations are served the board UI */
  staticDir?: string;
  /** public read-only view: mutating routes 403, the UI hides its actions */
  readOnly?: boolean;
}

export class TrackerServer {
  readonly server: http.Server;
  private ticker: NodeJS.Timeout | null = null;
  private readonly staticDir: string | undefined;
  readonly readOnly: boolean;
  /** index.html with the runtime config injected, read once and cached */
  private indexHtml?: string;

  constructor(
    readonly tracker: Tracker,
    private readonly opts: TrackerServerOptions = {},
  ) {
    this.staticDir = opts.staticDir;
    this.readOnly = opts.readOnly ?? false;
    this.server = http.createServer((req, res) => {
      void this.route(req, res).catch((err) => {
        send(res, 500, { error: err instanceof Error ? err.message : String(err) });
      });
    });
  }

  async listen(port = 0, host = "127.0.0.1"): Promise<number> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, host, () => resolve());
    });
    // A read-only view never advances the engine — it only reflects state.
    if (!this.readOnly) {
      const tickMs = this.opts.tickMs ?? 15_000;
      this.ticker = setInterval(() => void this.tracker.tick(), tickMs);
      this.ticker.unref();
    }
    return (this.server.address() as AddressInfo).port;
  }

  async close(): Promise<void> {
    if (this.ticker) clearInterval(this.ticker);
    await new Promise<void>((resolve, reject) =>
      this.server.close((err) => (err ? reject(err) : resolve())),
    );
  }

  private async route(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const method = req.method ?? "GET";
    // A browser navigation (Accept: text/html) to any board/ticket path is
    // answered with the SPA shell; the identical path still returns JSON to
    // programmatic callers, so shareable "/tickets/%2312" links just work.
    const wantsHtml =
      this.staticDir != null &&
      method === "GET" &&
      (req.headers.accept ?? "").includes("text/html");

    if (method === "GET" && url.pathname === "/health") {
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/tickets") {
      if (method === "GET") {
        if (wantsHtml) return this.serveIndex(res);
        return send(res, 200, { tickets: this.tracker.list() });
      }
      if (method === "POST") {
        if (this.readOnly) return send(res, 403, { error: READONLY_MESSAGE });
        try {
          const body = await readJson(req);
          const ticket = await this.tracker.file(body as never);
          return send(res, 201, { ticket });
        } catch (err) {
          return send(res, 400, { error: message(err) });
        }
      }
      return send(res, 405, { error: "method not allowed" });
    }

    const match = TICKET_ROUTE.exec(url.pathname);
    if (!match) {
      if (this.staticDir != null && (method === "GET" || method === "HEAD")) {
        return this.serveStatic(req, res, url.pathname);
      }
      return send(res, 404, { error: "not found" });
    }
    const ref = decodeURIComponent(match[1]!);
    const action = match[2];

    try {
      this.tracker.get(ref);
    } catch {
      // A shared link to a ticket that has since vanished should still render
      // the app (which shows an in-UI "no such ticket"), not a bare 404 page.
      if (wantsHtml && action == null) return this.serveIndex(res);
      return send(res, 404, { error: `no ticket ${ref}` });
    }

    try {
      if (action == null) {
        if (method !== "GET") return send(res, 405, { error: "method not allowed" });
        if (wantsHtml) return this.serveIndex(res);
        return send(res, 200, this.tracker.status(ref));
      }
      if (method === "GET" && action === "events") {
        const events = this.tracker.engine.store.readEvents(ref);
        const tail = Number(url.searchParams.get("tail") ?? events.length);
        return send(res, 200, { events: events.slice(-tail) });
      }
      if (method === "GET" && action === "journal") {
        const lines = this.tracker.engine.store.readJournal(ref);
        const tail = Number(url.searchParams.get("tail") ?? lines.length);
        return send(res, 200, { journal: lines.slice(-tail) });
      }
      if (method !== "POST") return send(res, 405, { error: "method not allowed" });
      if (this.readOnly) return send(res, 403, { error: READONLY_MESSAGE });
      const body = (await readJson(req)) as Record<string, unknown>;
      switch (action) {
        case "staff":
          return send(res, 200, { ticket: await this.tracker.staff(ref) });
        case "nudge": {
          if (typeof body["text"] !== "string") return send(res, 400, { error: "text required" });
          const mode = body["mode"];
          if (mode !== undefined && mode !== "enqueue" && mode !== "interrupt") {
            return send(res, 400, { error: 'mode must be "enqueue" or "interrupt"' });
          }
          const node = typeof body["node"] === "string" ? body["node"] : undefined;
          const receipt =
            mode === "interrupt"
              ? await this.tracker.interrupt(ref, body["text"], node)
              : this.tracker.nudge(ref, body["text"], node);
          return send(res, 200, {
            receipt: receipt.receipt,
            ...(receipt.steerId ? { steerId: receipt.steerId } : {}),
          });
        }
        case "pause":
          return send(res, 200, { ticket: await this.tracker.pause(ref) });
        case "resume":
          return send(res, 200, {
            ticket: await this.tracker.resume(ref, body["grant"] as never),
          });
        case "gate": {
          const { node, verdict, note } = body as {
            node?: string;
            verdict?: string;
            note?: string;
          };
          if (typeof node !== "string" || (verdict !== "pass" && verdict !== "fail")) {
            return send(res, 400, { error: "node and verdict (pass|fail) required" });
          }
          return send(res, 200, {
            ticket: await this.tracker.decideGate(ref, node, verdict, note),
          });
        }
        case "cancel":
          return send(res, 200, {
            ticket: await this.tracker.cancel(
              ref,
              typeof body["reason"] === "string" ? body["reason"] : undefined,
            ),
          });
        default:
          return send(res, 404, { error: `unknown action ${action}` });
      }
    } catch (err) {
      const msg = message(err);
      const status = /no ticket|does not exist/.test(msg)
        ? 404
        : /already|is (done|cancelled|parked|running)|not parked|not running|no run yet|still waits/.test(msg)
          ? 409
          : 400;
      return send(res, status, { error: msg });
    }
  }

  /** Serve the SPA shell with the runtime config (read-only flag) injected. */
  private serveIndex(res: http.ServerResponse): void {
    if (this.indexHtml == null) {
      let html: string;
      try {
        html = fs.readFileSync(path.join(this.staticDir!, "index.html"), "utf8");
      } catch {
        return send(res, 404, { error: "board UI is not built" });
      }
      const config = `<script>window.__BORED__=${JSON.stringify({
        readOnly: this.readOnly,
      })};</script>`;
      this.indexHtml = html.includes("<!--BORED_CONFIG-->")
        ? html.replace("<!--BORED_CONFIG-->", config)
        : html.replace("</head>", `${config}</head>`);
    }
    const payload = Buffer.from(this.indexHtml, "utf8");
    res.writeHead(200, {
      "content-type": MIME[".html"]!,
      "content-length": payload.length,
      "cache-control": "no-cache",
    });
    res.end(payload);
  }

  /** Serve a built asset from staticDir; fall back to the SPA shell (history routing). */
  private serveStatic(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    pathname: string,
  ): void {
    const root = path.resolve(this.staticDir!);
    const rel = decodeURIComponent(pathname).replace(/^\/+/, "");
    const resolved = path.resolve(root, rel);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      return send(res, 403, { error: "forbidden" });
    }
    let body: Buffer;
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) return this.serveIndex(res);
      body = fs.readFileSync(resolved);
    } catch {
      // Unknown path with no extension → an SPA route; hand back the shell.
      if (path.extname(resolved) === "") return this.serveIndex(res);
      return send(res, 404, { error: "not found" });
    }
    const type = MIME[path.extname(resolved).toLowerCase()] ?? "application/octet-stream";
    res.writeHead(200, {
      "content-type": type,
      "content-length": body.length,
      "cache-control": /\.[0-9a-f]{8,}\./i.test(rel)
        ? "public, max-age=31536000, immutable"
        : "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : body);
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function readJson(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("body is not valid JSON");
  }
}
