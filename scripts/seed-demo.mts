/**
 * Boots a tracker over the simulated adapter, files a spread of tickets across
 * every column (with a #N/#N.x tree, cross-ticket needs, a parked human gate,
 * and journal/event history), then serves the board UI on --port. Purely for
 * eyeballing / screenshots — never wired into the real service.
 *
 *   tsx scripts/seed-demo.mts --port 7788 [--static web/dist] [--read-only]
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CollectingSink,
  ManualClock,
  SimulatedMergeProvider,
  SimulatedSpawnAdapter,
  Tracker,
  TrackerServer,
} from "../src/index.js";
import type { FlowSpec, HarnessSpec } from "../src/index.js";

const worker = (cast: HarnessSpec, onPass = "done"): FlowSpec["nodes"][string] => ({
  kind: "worker",
  cast,
  onPass,
  onFail: "park",
});
const onePass = (cast: HarnessSpec): FlowSpec => ({
  version: 1,
  entry: "implement",
  nodes: { implement: worker(cast) },
});
const gated = (cast: HarnessSpec): FlowSpec => ({
  version: 1,
  entry: "implement",
  nodes: {
    implement: worker(cast, "review"),
    review: { kind: "gate", by: "human", onPass: "done", onFail: "implement" },
  },
});

const opus: HarnessSpec = { harness: "claude", model: "claude-opus-4-8", effort: "xhigh" };
const sonnet: HarnessSpec = { harness: "claude", model: "claude-sonnet-5", effort: "high" };
const pi: HarnessSpec = { harness: "pi", effort: "low" };

/** Build a tracker pre-loaded with a demo board that touches every column. */
export async function seedTracker(root: string): Promise<Tracker> {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });

  const clock = new ManualClock();
  const adapter = new SimulatedSpawnAdapter(clock);
  const tracker = new Tracker(root, adapter, new SimulatedMergeProvider(), new CollectingSink(), {
    clock,
    ownerDM: "dm",
  });
  adapter.connect((ref, seatKey, ev) => tracker.engine.deliverWorkerEvent(ref, seatKey, ev));

  const drive = async (node: string, fn: (s: ReturnType<typeof adapter.seat>) => Promise<void>) => {
    const seat = adapter.seat(node);
    await fn(seat);
    await tracker.settle();
  };

  // #1 — a running parent with children in three different columns.
  await tracker.file({
    title: "Rework the ingest pipeline for backpressure",
    body: "The ingest path drops events under load. Introduce a bounded queue with backpressure and a dead-letter sink, and prove it holds at 5× peak.\n\nThis is the umbrella ticket; the concrete work lives in the subtasks.",
    criteria: [
      "queue is bounded and applies backpressure",
      "dead-letter sink is durable",
      "load test holds at 5× peak",
    ],
    cast: opus,
    flow: onePass(opus),
  });
  await drive("implement", async (s) => {
    await s.ready();
    await s.turn(4);
    await s.fileChange("src/ingest/queue.ts");
    await s.checkpoint();
    await s.turn(2);
  });
  tracker.nudge("#1", "keep the public API stable; only the internals change", "implement");

  // #1.1 — running child
  await tracker.file({
    title: "Bounded queue with backpressure",
    body: "Implement the ring buffer and the backpressure signal.",
    parent: "#1",
    cast: sonnet,
    flow: onePass(sonnet),
  });
  await drive("implement", async (s) => {
    await s.ready();
    await s.turn(3);
    await s.fileChange("src/ingest/ring.ts");
    await s.checkpoint();
  });

  // #1.2 — child parked at a human gate → in_review
  await tracker.file({
    title: "Durable dead-letter sink",
    body: "Persist rejected events so nothing is silently dropped.",
    criteria: ["survives a crash mid-write", "replayable"],
    parent: "#1",
    cast: sonnet,
    flow: gated(sonnet),
  });
  await drive("implement", async (s) => {
    await s.ready();
    await s.turn(5);
    await s.fileChange("src/ingest/dead-letter.ts");
    await s.complete({ summary: "dead-letter sink implemented; awaiting review" });
  });

  // #1.3 — child done
  await tracker.file({ title: "Load harness at 5× peak", parent: "#1", flow: onePass(pi) });
  await drive("implement", async (s) => {
    await s.ready();
    await s.turn(2);
    await s.complete({ summary: "load harness green at 5× peak" });
  });

  // #2 — top-level parked at a human gate → in_review
  await tracker.file({
    title: "Public read-only board view",
    body: "Expose the board and ticket detail as a shareable, read-only surface behind the tunnel.",
    criteria: ["mutations refused in read-only mode", "shareable ticket URLs resolve"],
    cast: opus,
    flow: gated(opus),
  });
  await drive("implement", async (s) => {
    await s.ready();
    await s.turn(6);
    await s.fileChange("src/server.ts");
    await s.complete({ summary: "read-only mode + shareable URLs; ready for review" });
  });

  // #3 — done
  await tracker.file({
    title: "Add tabular-nums to ticking counters",
    body: "Numbers that update on a poll must not jitter.",
    cast: pi,
    flow: onePass(pi),
  });
  await drive("implement", async (s) => {
    await s.ready();
    await s.complete({ summary: "done" });
  });

  // #4 — cancelled
  await tracker.file({
    title: "Rewrite the store in a second language",
    body: "Descoped — not worth the maintenance surface.",
    cast: sonnet,
    flow: onePass(sonnet),
  });
  await tracker.cancel("#4", "descoped by ro — not worth the maintenance surface");

  // #5 — backlog, blocked on #2 (which is still in review)
  await tracker.file({
    title: "Announce the public board in #general",
    body: "Once the read-only view ships, post the link.",
    needs: ["#2"],
    cast: pi,
    flow: onePass(pi),
  });

  // #6 — todo, filed but not staffed yet
  await tracker.file({
    title: "Keyboard shortcuts for column navigation",
    body: "j/k to move between cards, o to open.",
    cast: sonnet,
    flow: onePass(sonnet),
    autoStaff: false,
  });

  await tracker.settle();
  return tracker;
}

export async function seedAndServe(opts: {
  root: string;
  port: number;
  staticDir: string;
  readOnly?: boolean;
}): Promise<TrackerServer> {
  const tracker = await seedTracker(opts.root);
  const server = new TrackerServer(tracker, {
    staticDir: opts.staticDir,
    readOnly: opts.readOnly ?? false,
    tickMs: 3_600_000,
  });
  await server.listen(opts.port);
  return server;
}

// ── standalone CLI ───────────────────────────────────────────────────────
const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const argv = process.argv.slice(2);
  const arg = (f: string, d: string) => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1]! : d;
  };
  const port = Number(arg("--port", "7788"));
  const staticDir = path.resolve(arg("--static", path.join(process.cwd(), "web/dist")));
  const root = path.resolve(arg("--root", path.join(process.cwd(), ".demo-root")));
  const readOnly = argv.includes("--read-only") || process.env["BORED_READONLY"] === "1";

  seedAndServe({ root, port, staticDir, readOnly })
    .then((server) => {
      const states = server.tracker
        .list()
        .map((t) => `${t.ref}:${t.state}`)
        .join("  ");
      console.log(`bored demo on http://127.0.0.1:${port}${readOnly ? " [read-only]" : ""}`);
      console.log(states);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
