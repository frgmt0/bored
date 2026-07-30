#!/usr/bin/env node
/**
 * The operator surface. Read verbs go straight to the store; mutation goes
 * through the HTTP API (or boots the whole stack with `serve`), so the CLI
 * is no longer read-only.
 *
 * local reads:
 *   bored lint <spec.json|flow.b> [--max-workers N]
 *   bored asm <flow.b>          compile a .b program to its JSON spec
 *   bored status <ref> [--root DIR]
 *   bored journal <ref> [--root DIR] [--tail N]
 *   bored events <ref> [--root DIR] [--tail N]
 *
 * the server:
 *   bored serve [--root DIR] [--repo DIR] [--port N] [--worker "cmd arg…"]
 *
 * against a server (--api http://127.0.0.1:PORT, or BORED_API):
 *   bored board
 *   bored file --title T [--body B] [--criteria C]… [--needs R]…
 *                    [--parent R] [--flow spec.json | --flow-script flow.mjs|flow.b]
 *                    [--no-auto-staff]
 *   bored ticket <ref>
 *   bored staff <ref>
 *   bored nudge <ref> "text" [--node N]
 *   bored gate <ref> --node N --verdict pass|fail [--note T]
 *   bored pause <ref> | resume <ref> [--extra-visits N] | cancel <ref> [--reason T]
 */
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import { fileURLToPath } from "node:url";
import { lintFlowSpec } from "./spec/lint.js";
import { assembleBasm } from "./authoring/basm.js";
import { maxVisitsOf } from "./spec/types.js";
import { RunStore } from "./run/store.js";
import { Tracker } from "./tracker/tracker.js";
import { TrackerServer } from "./server.js";
import { GitWorktreeSpawnAdapter, GitMergeProvider } from "./adapters/git.js";
import { ProcessSpawnAdapter } from "./adapters/process.js";
import { systemClock, type Announcement } from "./engine/ports.js";

const argv = process.argv.slice(2);

function arg(flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function args(flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === flag && argv[i + 1] != null) out.push(argv[i + 1]!);
  }
  return out;
}

function has(flag: string): boolean {
  return argv.includes(flag);
}

function rootDir(): string {
  const explicit = arg("--root");
  if (explicit) return explicit;
  const current = path.join(os.homedir(), ".bored");
  const legacy = path.join(os.homedir(), ".beckett"); // pre-rename default root
  // Keep serving an existing legacy root until it is moved: rename it with
  //   mv ~/.beckett ~/.bored
  if (!fs.existsSync(current) && fs.existsSync(legacy)) {
    console.error(`note: using legacy root ${legacy} — rename it to ${current} when convenient`);
    return legacy;
  }
  return current;
}

function apiBase(): string {
  // BORED_API wins; RUN_OF_SHOW_API is the pre-rename name, still honoured.
  return (
    arg("--api") ??
    process.env["BORED_API"] ??
    process.env["RUN_OF_SHOW_API"] ??
    "http://127.0.0.1:7770"
  );
}

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function api(method: string, pathname: string, body?: unknown): Promise<unknown> {
  const res = await fetch(`${apiBase()}${pathname}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = (await res.json()) as { error?: string };
  if (!res.ok) fail(`API ${res.status}: ${data.error ?? "unknown error"}`);
  return data;
}

const refPath = (ref: string, action?: string) =>
  `/tickets/${encodeURIComponent(ref)}${action ? `/${action}` : ""}`;

const [command, target] = argv;

switch (command) {
  case "lint": {
    if (!target) fail("usage: bored lint <spec.json|flow.b>");
    const maxWorkers = arg("--max-workers");
    const lintOpts = maxWorkers ? { maxWorkers: Number(maxWorkers) } : {};
    // Bored Assembly: assemble (which lints) instead of parsing JSON.
    if (target.endsWith(".b")) {
      try {
        const program = assembleBasm(fs.readFileSync(target, "utf8"), lintOpts);
        const meta = [
          program.needs?.length ? `needs ${program.needs.join(", ")}` : null,
          program.stateMap ? `statemap ${Object.keys(program.stateMap).length}` : null,
        ].filter(Boolean);
        console.log(
          `OK — ${Object.keys(program.flow.nodes).length} nodes, entry "${program.flow.entry}"${meta.length ? ` (${meta.join(" · ")})` : ""}`,
        );
        process.exit(0);
      } catch (err) {
        console.error(`ERROR ${err instanceof Error ? err.message : String(err)}`);
        process.exit(1);
      }
    }
    const data = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;
    const result = lintFlowSpec(data, lintOpts);
    if (result.ok) {
      console.log(`OK — ${Object.keys(result.spec!.nodes).length} nodes, entry "${result.spec!.entry}"`);
      if (result.requiresConfirm) console.log("note: a seat requires the confirm-before-cast handshake");
      process.exit(0);
    }
    for (const issue of result.errors) {
      console.error(`ERROR [${issue.code}]${issue.node ? ` at ${issue.node}` : ""}: ${issue.message}`);
    }
    process.exit(1);
  }
  case "asm": {
    if (!target) fail("usage: bored asm <flow.b>");
    try {
      const program = assembleBasm(fs.readFileSync(target, "utf8"));
      console.log(JSON.stringify(program.flow, null, 2));
    } catch (err) {
      console.error(`ERROR ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    }
    break;
  }
  case "status": {
    if (!target) fail("usage: bored status <ref>");
    const store = new RunStore(rootDir());
    if (!store.exists(target)) fail(`no run "${target}" under ${rootDir()}`);
    const run = store.fold(target);
    console.log(`${run.taskRef} — ${run.status.toUpperCase()}${run.outcome ? ` (${run.outcome})` : ""}`);
    console.log(`opened ${run.openedAt}${run.closedAt ? `, closed ${run.closedAt}` : ""}`);
    console.log(`spend $${run.spend.usd.toFixed(2)}  seats ${Object.keys(run.seats).length}`);
    if (run.parked) {
      console.log(`parked: ${run.parked.reason}${run.parked.node ? ` at ${run.parked.node}` : ""} since ${run.parked.since}`);
    }
    console.log("nodes:");
    for (const [id, node] of Object.entries(run.spec.nodes)) {
      const visits = run.visits[id] ?? 0;
      const cursorsHere = run.cursors.filter((c) => c.node === id);
      const marks = [
        id === run.spec.entry ? "entry" : null,
        visits ? `visits ${visits}/${maxVisitsOf(node)}` : "unvisited",
        cursorsHere.length
          ? `cursor${cursorsHere.length > 1 ? "s" : ""}: ${cursorsHere
              .map((c) => `${c.phase}${c.arm != null ? `(arm ${c.arm})` : ""}`)
              .join(", ")}`
          : null,
        run.spend.byNode[id] ? `$${run.spend.byNode[id]!.toFixed(2)}` : null,
      ].filter(Boolean);
      console.log(`  ${id} [${node.kind}] — ${marks.join(" · ")}`);
    }
    if (run.activeAlarms.length) {
      console.log("alarms:");
      for (const a of run.activeAlarms) console.log(`  ${a.type}${a.seatKey ? ` on ${a.seatKey}` : ""}: ${a.evidence}`);
    }
    break;
  }
  case "journal": {
    if (!target) fail("usage: bored journal <ref>");
    const store = new RunStore(rootDir());
    const lines = store.readJournal(target);
    const tail = Number(arg("--tail") ?? lines.length);
    for (const line of lines.slice(-tail)) console.log(line);
    break;
  }
  case "events": {
    if (!target) fail("usage: bored events <ref>");
    const store = new RunStore(rootDir());
    const events = store.readEvents(target);
    const tail = Number(arg("--tail") ?? events.length);
    for (const ev of events.slice(-tail)) console.log(JSON.stringify(ev));
    break;
  }
  case "serve": {
    const root = rootDir();
    const repo = arg("--repo") ?? process.cwd();
    const port = Number(arg("--port") ?? 7770);
    const readOnly = has("--read-only") || process.env["BORED_READONLY"] === "1";
    // Default to the built SPA next to this module (dist/cli.js → ../web/dist,
    // src/cli.ts → ../web/dist); --static overrides, --no-ui disables it.
    const staticDir = has("--no-ui")
      ? undefined
      : (arg("--static") ??
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "dist"));
    const workerCmd = arg("--worker");
    // A read-only public view serves reads only; it never spawns workers.
    if (!workerCmd && !readOnly) {
      fail(
        'serve needs --worker "cmd arg…" — the command spawned per seat in its worktree (speaks the JSONL driver protocol; see src/adapters/process.ts)',
      );
    }
    const git = new GitWorktreeSpawnAdapter(repo, systemClock);
    const [cmd, ...cmdArgs] = (workerCmd ?? "true").split(/\s+/);
    const timeoutMs = arg("--execution-timeout-ms");
    const spawner = new ProcessSpawnAdapter(git, () => ({ cmd: cmd!, args: cmdArgs }), {
      ...(timeoutMs ? { executionTimeoutMs: Number(timeoutMs) } : {}),
    });
    const sink = {
      deliver: (a: Announcement) =>
        console.log(`[${a.severity.toUpperCase()}] → ${a.target}: ${a.text}`),
    };
    const tracker = new Tracker(root, spawner, new GitMergeProvider(git), sink, {
      clock: systemClock,
      maxWorkers: Number(arg("--max-workers") ?? 4),
      ownerDM: arg("--owner-dm") ?? "owner",
    });
    spawner.connect((ref, seatKey, ev) => tracker.engine.deliverWorkerEvent(ref, seatKey, ev));
    let stopping = false;
    const stop = (signal: "SIGINT" | "SIGTERM") => {
      if (stopping) return;
      stopping = true;
      void tracker.engine.shutdown(`tracker received ${signal}`).then(() => spawner.shutdown(`tracker received ${signal}`)).finally(() => process.exit(0));
    };
    process.once("SIGINT", () => stop("SIGINT"));
    process.once("SIGTERM", () => stop("SIGTERM"));
    void tracker.recover().then(async () => {
      const server = new TrackerServer(tracker, {
        ...(staticDir !== undefined ? { staticDir } : {}),
        readOnly,
      });
      const bound = await server.listen(port);
      const ui = staticDir ? ` — board UI from ${staticDir}` : "";
      console.log(
        `bored tracker listening on http://127.0.0.1:${bound} (root ${root}, repo ${repo})${readOnly ? " [read-only]" : ""}${ui}`,
      );
    });
    break;
  }
  case "board": {
    void api("GET", "/tickets").then((data) => {
      const tickets = (data as { tickets: Array<Record<string, unknown>> }).tickets;
      for (const t of tickets) {
        console.log(
          `${String(t["ref"]).padEnd(8)} ${String(t["state"]).padEnd(13)} ${t["title"]}${t["stateReason"] ? `  (${t["stateReason"]})` : ""}`,
        );
      }
    });
    break;
  }
  case "file": {
    const title = arg("--title");
    if (!title) fail("usage: bored file --title T [--body B] [--criteria C]… [--needs R]…");
    const flowFile = arg("--flow");
    void api("POST", "/tickets", {
      title,
      ...(arg("--body") !== undefined ? { body: arg("--body") } : {}),
      ...(args("--criteria").length ? { criteria: args("--criteria") } : {}),
      ...(args("--needs").length ? { needs: args("--needs") } : {}),
      ...(arg("--parent") !== undefined ? { parent: arg("--parent") } : {}),
      ...(arg("--channel") !== undefined ? { originChannel: arg("--channel") } : {}),
      ...(flowFile ? { flow: JSON.parse(fs.readFileSync(flowFile, "utf8")) } : {}),
      ...(arg("--flow-script") !== undefined
        ? { flowScript: path.resolve(arg("--flow-script")!) }
        : {}),
      ...(has("--no-auto-staff") ? { autoStaff: false } : {}),
    }).then((data) => console.log(JSON.stringify((data as { ticket: unknown }).ticket, null, 2)));
    break;
  }
  case "ticket": {
    if (!target) fail("usage: bored ticket <ref>");
    void api("GET", refPath(target)).then((d) => console.log(JSON.stringify(d, null, 2)));
    break;
  }
  case "staff": {
    if (!target) fail("usage: bored staff <ref>");
    void api("POST", refPath(target, "staff")).then((d) => console.log(JSON.stringify(d, null, 2)));
    break;
  }
  case "nudge": {
    const text = argv[2];
    if (!target || !text) fail('usage: bored nudge <ref> "text" [--node N] [--interrupt]');
    void api("POST", refPath(target, "nudge"), {
      text,
      ...(arg("--node") !== undefined ? { node: arg("--node") } : {}),
      ...(has("--interrupt") ? { mode: "interrupt" } : {}),
    }).then((d) => console.log(JSON.stringify(d)));
    break;
  }
  case "gate": {
    const node = arg("--node");
    const verdict = arg("--verdict");
    if (!target || !node || !verdict) fail("usage: bored gate <ref> --node N --verdict pass|fail");
    void api("POST", refPath(target, "gate"), {
      node,
      verdict,
      ...(arg("--note") !== undefined ? { note: arg("--note") } : {}),
    }).then((d) => console.log(JSON.stringify(d, null, 2)));
    break;
  }
  case "pause":
  case "cancel": {
    if (!target) fail(`usage: bored ${command} <ref>`);
    void api("POST", refPath(target, command), {
      ...(arg("--reason") !== undefined ? { reason: arg("--reason") } : {}),
    }).then((d) => console.log(JSON.stringify(d, null, 2)));
    break;
  }
  case "resume": {
    if (!target) fail("usage: bored resume <ref> [--extra-visits N] [--extra-usd N]");
    const grant: Record<string, number> = {};
    if (arg("--extra-visits")) grant["extraVisits"] = Number(arg("--extra-visits"));
    if (arg("--extra-usd")) grant["extraUsd"] = Number(arg("--extra-usd"));
    void api("POST", refPath(target, "resume"), Object.keys(grant).length ? { grant } : {}).then(
      (d) => console.log(JSON.stringify(d, null, 2)),
    );
    break;
  }
  default:
    fail(
      "usage: bored <lint|asm|status|journal|events|serve|board|file|ticket|staff|nudge|gate|pause|resume|cancel> ...",
    );
}
