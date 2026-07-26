/**
 * The board UI surface added on top of the JSON API: content negotiation
 * (a browser navigating to /tickets/%23N gets the SPA shell, a programmatic
 * caller gets JSON), static asset serving with an SPA fallback, the injected
 * read-only config, and read-only mode refusing every mutating route.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CollectingSink,
  ManualClock,
  SimulatedMergeProvider,
  SimulatedSpawnAdapter,
  Tracker,
  TrackerServer,
  presets,
} from "../src/index.js";

function makeStaticDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ros-web-"));
  fs.writeFileSync(
    path.join(dir, "index.html"),
    "<!doctype html><html><head><!--BORED_CONFIG--></head><body><div id=root></div></body></html>",
  );
  fs.writeFileSync(path.join(dir, "app.js"), "console.log('spa');");
  return dir;
}

function rig(opts: { readOnly?: boolean } = {}) {
  const clock = new ManualClock();
  const adapter = new SimulatedSpawnAdapter(clock);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ros-webrig-"));
  const tracker = new Tracker(root, adapter, new SimulatedMergeProvider(), new CollectingSink(), {
    clock,
    ownerDM: "dm",
  });
  adapter.connect((ref, seatKey, ev) => tracker.engine.deliverWorkerEvent(ref, seatKey, ev));
  const server = new TrackerServer(tracker, {
    tickMs: 60_000,
    staticDir: makeStaticDir(),
    readOnly: opts.readOnly ?? false,
  });
  return { server, tracker };
}

let base: string;
let current: { server: TrackerServer; tracker: Tracker };

async function html(pathname: string): Promise<{ status: number; body: string; type: string }> {
  const res = await fetch(`${base}${pathname}`, { headers: { accept: "text/html" } });
  return {
    status: res.status,
    body: await res.text(),
    type: res.headers.get("content-type") ?? "",
  };
}
async function json(
  method: string,
  pathname: string,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers: { accept: "application/json" },
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

afterEach(async () => {
  await current.server.close();
});

describe("the board UI surface", () => {
  beforeEach(async () => {
    current = rig();
    const port = await current.server.listen(0);
    base = `http://127.0.0.1:${port}`;
    await current.tracker.file({ title: "a ticket", body: "b", flow: presets.onePass() });
  });

  it("negotiates HTML vs JSON on the same ticket path", async () => {
    const page = await html("/tickets/%231");
    expect(page.status).toBe(200);
    expect(page.type).toContain("text/html");
    expect(page.body).toContain('id=root');

    const data = await json("GET", "/tickets/%231");
    expect(data.status).toBe(200);
    expect((data.data["ticket"] as { ref: string }).ref).toBe("#1");
  });

  it("serves the SPA at / and for unknown client routes, and static assets directly", async () => {
    expect((await html("/")).status).toBe(200);
    const asset = await fetch(`${base}/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get("content-type")).toContain("javascript");
    // an unknown, extensionless path is an SPA route → the shell, not a 404
    const spa = await html("/anything/deep");
    expect(spa.status).toBe(200);
    expect(spa.type).toContain("text/html");
  });

  it("injects the read-only flag as false when writable", async () => {
    expect((await html("/")).body).toContain('"readOnly":false');
  });
});

describe("read-only mode", () => {
  beforeEach(async () => {
    current = rig({ readOnly: true });
    const port = await current.server.listen(0);
    base = `http://127.0.0.1:${port}`;
    await current.tracker.file({ title: "seed", body: "b", flow: presets.onePass() });
  });

  it("serves reads but refuses every mutating route with 403", async () => {
    // reads still work
    expect((await json("GET", "/tickets")).status).toBe(200);
    expect((await json("GET", "/tickets/%231")).status).toBe(200);
    // the injected config announces read-only to the UI
    expect((await html("/")).body).toContain('"readOnly":true');
    // every mutation is refused
    for (const route of ["/tickets/%231/pause", "/tickets/%231/cancel", "/tickets/%231/staff"]) {
      expect((await json("POST", route)).status).toBe(403);
    }
    expect((await json("POST", "/tickets")).status).toBe(403);
  });
});
