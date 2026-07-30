/**
 * Bored Assembly (.b): the assembler (parse → link → lint), the
 * loadFlowScript routing, and scripted filing through the tracker —
 * including `depends on` lines becoming real cross-ticket needs.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assembleBasm,
  BasmError,
  CollectingSink,
  loadFlowScript,
  ManualClock,
  SimulatedMergeProvider,
  SimulatedSpawnAdapter,
  Tracker,
  type FanoutNode,
  type GateNode,
  type JoinNode,
  type WorkerNode,
} from "../src/index.js";

function scriptFile(source: string, name = "test.flow.b"): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ros-basm-"));
  const file = path.join(dir, name);
  fs.writeFileSync(file, source);
  return file;
}

interface Rig {
  tracker: Tracker;
  adapter: SimulatedSpawnAdapter;
  root: string;
}

function makeRig(root?: string): Rig {
  const clock = new ManualClock();
  const adapter = new SimulatedSpawnAdapter(clock);
  const dir = root ?? fs.mkdtempSync(path.join(os.tmpdir(), "ros-basm-rig-"));
  const tracker = new Tracker(dir, adapter, new SimulatedMergeProvider(), new CollectingSink(), {
    clock,
    ownerDM: "dm",
  });
  adapter.connect((ref, seatKey, ev) => tracker.engine.deliverWorkerEvent(ref, seatKey, ev));
  return { tracker, adapter, root: dir };
}

const ONE_PASS_BODY = `
implement:
  worker  pi effort=low
  brief   "do the thing"
  onpass  done
  onfail  park
`;

const ONE_PASS = `
;; the smallest useful program
init    one-pass
${ONE_PASS_BODY}
end
`;

const DEPLOY = fs.readFileSync(path.resolve("examples/flows/deploy.b"), "utf8");

describe("the assembler — well-formed programs", () => {
  it("assembles the minimal program to the one-pass shape", () => {
    const { name, flow } = assembleBasm(ONE_PASS);
    expect(name).toBe("one-pass");
    expect(flow.entry).toBe("implement");
    const impl = flow.nodes["implement"] as WorkerNode;
    expect(impl).toMatchObject({
      kind: "worker",
      cast: { harness: "pi", effort: "low" },
      brief: "do the thing",
      onPass: "done",
      onFail: "park", // the assembly default, like the builder's
    });
  });

  it("assembles the full deploy flow: fanout → join → review gate → human signoff", () => {
    const program = assembleBasm(DEPLOY);
    expect(program.name).toBe("deploy");
    expect(program.needs).toEqual(["#1"]);
    const spec = program.flow;
    expect(spec.entry).toBe("split");
    expect(Object.keys(spec.nodes)).toEqual(["split", "land", "review", "signoff"]);
    expect(spec.budget).toEqual({ usd: 40, wallClockS: 7200, maxConcurrent: 4 });
    expect(spec.supervise).toEqual({ leaseS: 120, quietStrikes: 3 });

    const split = spec.nodes["split"] as FanoutNode;
    expect(split.kind).toBe("fanout");
    expect(split.join).toBe("land");
    expect(split.isolation).toBe("worktree-each");
    expect(split.arms).toHaveLength(2);
    expect(split.arms[0]).toMatchObject({
      cast: { harness: "pi", effort: "high" }, // the named cast, resolved
      brief: "own the backend half of the deploy",
    });

    const land = spec.nodes["land"] as JoinNode;
    expect(land).toMatchObject({ kind: "join", strategy: "all-merge", onPass: "review" });

    const review = spec.nodes["review"] as GateNode;
    expect(review.onFail).toBe("split"); // the bounded rework loop
    expect(review.maxFails).toBe(2);
    expect(review.by).toMatchObject({
      cast: { harness: "claude", model: "claude-sonnet-5", effort: "high" },
      rubric: "criteria-vs-diff on the joined diff",
    });

    expect(spec.nodes["signoff"]).toMatchObject({ kind: "gate", by: "human", onPass: "done" });
  });

  it("handles comments, glued comments, blank lines and ;; inside strings", () => {
    const { flow } = assembleBasm(`
;; leading comment
implement:               ;; trailing comment
  worker pi;; glued comment
  brief "semi;;colons ;; are fine in strings"
  onpass done ;; bye
;; a whole comment line

`);
    expect((flow.nodes["implement"] as WorkerNode).brief).toBe(
      "semi;;colons ;; are fine in strings",
    );
  });

  it("unescapes strings and glues quoted segments into key=value operands", () => {
    const { flow } = assembleBasm(`
implement:
  worker pi
  brief "line one\\nline two \\"quoted\\" \\\\"
  artifact "docs/out.md"
  onpass review
review:
  gate claude rubric="check \\"the diff\\" carefully"
  onpass done
`);
    const impl = flow.nodes["implement"] as WorkerNode;
    expect(impl.brief).toBe('line one\nline two "quoted" \\');
    const review = flow.nodes["review"] as GateNode;
    expect(review.by).toMatchObject({ rubric: 'check "the diff" carefully' });
  });

  it("resolves named casts with per-use overrides, and bare harnesses inline", () => {
    const { flow } = assembleBasm(`
cast base = pi effort=high
implement:
  worker base effort=low model=pi-2
  onpass review
review:
  gate codex effort=medium rubric="r"
  onpass done
`);
    expect((flow.nodes["implement"] as WorkerNode).cast).toEqual({
      harness: "pi",
      effort: "low",
      model: "pi-2",
    });
    const review = flow.nodes["review"] as GateNode;
    expect(review.by).toMatchObject({ cast: { harness: "codex", effort: "medium" } });
  });

  it("supports quorum joins, shared fanout, retries 0 and statemap", () => {
    const program = assembleBasm(`
statemap split = in_progress
split:
  fanout into=vote isolation=shared
  arm pi "a"
  arm pi "b"
  arm pi "c"
  retries 0
vote:
  join quorum k=2
  onpass done
`);
    expect(program.stateMap).toEqual({ split: "in_progress" });
    const split = program.flow.nodes["split"] as FanoutNode;
    expect(split.isolation).toBe("shared");
    expect(split.retries).toBe(0);
    expect(split.arms).toHaveLength(3);
    expect(program.flow.nodes["vote"]).toMatchObject({ strategy: "quorum", quorumK: 2 });
  });

  it("supports judge joins — a cast seat reads every arm's diff", () => {
    const program = assembleBasm(`
split:
  fanout into=pick
  arm pi "variant a"
  arm codex "variant b"
pick:
  join judge claude effort=low
  onpass done
`);
    expect(program.flow.nodes["pick"]).toMatchObject({
      strategy: { judge: { harness: "claude", effort: "low" } },
    });
  });

  it("accepts a kind instruction on the label line, and a rubric line in a gate", () => {
    const { flow } = assembleBasm(`
implement: worker pi effort=low
  onpass review
review: gate claude
  rubric "criteria-vs-diff"
  onpass done
  onfail implement
`);
    expect(flow.nodes["implement"]).toMatchObject({ kind: "worker", onPass: "review" });
    expect(flow.nodes["review"]).toMatchObject({ kind: "gate", onFail: "implement" });
  });

  it("a cast named human shadows the keyword", () => {
    const { flow } = assembleBasm(`
cast human = pi effort=low
check:
  gate human rubric="not actually a person"
  onpass done
`);
    expect(flow.nodes["check"]).toMatchObject({
      by: { cast: { harness: "pi", effort: "low" } },
    });
  });

  it("the shipped examples assemble", () => {
    for (const f of ["one-pass.b", "deploy.b"]) {
      const src = fs.readFileSync(path.resolve("examples/flows", f), "utf8");
      expect(() => assembleBasm(src)).not.toThrow();
    }
  });
});

describe("the assembler — refusals, all line-numbered", () => {
  const bad = (src: string) => () => assembleBasm(src);

  it("rejects unknown instructions, in the header and in a node", () => {
    expect(bad("wobble\n")).toThrow(BasmError);
    expect(bad("wobble\n")).toThrow(/line 1: unknown instruction "wobble"/);
    expect(bad("a:\n  worker pi\n  frobnicate\n  onpass done\n")).toThrow(
      /line 3: unknown instruction "frobnicate" in node "a"/,
    );
  });

  it("rejects duplicate labels and duplicate casts", () => {
    expect(bad("a:\n  worker pi\n  onpass done\na:\n  worker pi\n  onpass done\n")).toThrow(
      /line 4: duplicate label "a" \(first defined on line 1\)/,
    );
    expect(bad("cast x = pi\ncast x = codex\n")).toThrow(/cast "x" is already defined/);
  });

  it("rejects kind-less nodes, double kinds and missing edges", () => {
    expect(bad("a:\n  onpass done\nb:\n  worker pi\n  onpass done\n")).toThrow(
      /node "a" has no kind/,
    );
    expect(bad("a:\n  brief \"nothing\"\nb:\n  worker pi\n  onpass done\n")).toThrow(
      /brief is only valid on a worker node/,
    );
    expect(bad("a:\n  worker pi\n  gate human\n  onpass done\n")).toThrow(
      /node "a" already has kind "worker"/,
    );
    expect(bad("a:\n  worker pi\n")).toThrow(/worker "a" needs an onpass edge/);
  });

  it("rejects malformed gates, fanouts and joins with precise messages", () => {
    expect(bad("a:\n  gate claude\n  onpass done\n")).toThrow(/gate "a" needs a rubric/);
    expect(bad("a:\n  fanout\n  arm pi\n  arm pi\n")).toThrow(/fanout "a" needs a join target/);
    expect(bad("a:\n  fanout into=j\n  arm pi\nj:\n  join first\n  onpass done\n")).toThrow(
      /fanout "a" needs at least two arms/,
    );
    expect(
      bad("a:\n  fanout into=j\n  arm pi\n  arm pi\nj:\n  join quorum\n  onpass done\n"),
    ).toThrow(/join quorum needs k=<n>/);
    expect(bad("a:\n  join sideways\n  onpass done\n")).toThrow(
      /unknown join strategy "sideways"/,
    );
    expect(bad("a:\n  fanout into=j\n  arm pi\n  arm pi\n  onpass done\n")).toThrow(
      /a fanout's only edge is into=<join>/,
    );
  });

  it("rejects bad operands: effort, numbers, options, refs, escapes, strings", () => {
    expect(bad("a:\n  worker pi effort=extreme\n  onpass done\n")).toThrow(
      /line 2: bad effort "extreme"/,
    );
    expect(bad("a:\n  worker pi\n  onpass done\n  visits lots\n")).toThrow(
      /visits must be a whole number/,
    );
    expect(bad("a:\n  worker pi speed=fast\n  onpass done\n")).toThrow(/unknown option "speed"/);
    expect(bad("depends on branch\na:\n  worker pi\n  onpass done\n")).toThrow(
      /bad ticket ref "branch"/,
    );
    expect(bad('a:\n  worker pi\n  brief "oops\\q"\n  onpass done\n')).toThrow(/bad escape/);
    expect(bad('a:\n  worker pi\n  brief "never closed\n  onpass done\n')).toThrow(
      /unterminated string/,
    );
  });

  it("rejects misplaced instructions and structural errors", () => {
    expect(bad("a:\n  worker pi\n  arm pi\n  onpass done\n")).toThrow(
      /arm is only valid inside a fanout/,
    );
    expect(bad("a:\n  gate human\n  rubric \"r\"\n  onpass done\n")).toThrow(
      /rubric is only valid on a cast gate/,
    );
    expect(bad("a:\n  worker pi\n  onpass done\n  retries 0\nb:\n  gate human\n  onpass done\n  retries 1\n")).toThrow(
      /retries is only valid on worker and fanout/,
    );
    expect(bad("entry ghost\na:\n  worker pi\n  onpass done\n")).toThrow(
      /line 1: entry "ghost" is not a label/,
    );
    expect(bad("statemap ghost = todo\na:\n  worker pi\n  onpass done\n")).toThrow(
      /line 1: statemap references unknown label "ghost"/,
    );
    expect(bad("init x\na:\n  worker pi\n  onpass done\n")).toThrow(/never closed/);
    expect(bad("a:\n  worker pi\n  onpass done\nend\nbudget usd 5\n")).toThrow(
      /content after end/,
    );
    expect(bad("entry a\ninit late\na:\n  worker pi\n  onpass done\n")).toThrow(
      /init must be the first instruction/,
    );
    expect(bad(";; nothing here\n")).toThrow(/empty program/);
  });

  it("still runs the full linter: unknown edges and bad graphs never assemble", () => {
    expect(bad("a:\n  worker pi\n  onpass ghost\n")).toThrow(/unknown_edge_target/);
    expect(bad("a:\n  worker pi\n  onpass done\nb:\n  worker pi\n  onpass done\n")).toThrow(
      /unreachable_node/,
    );
  });
});

describe("loadFlowScript with .b files", () => {
  it("routes .b to the assembler: flow, needs, stateMap, scriptPath — no hooks", async () => {
    const file = scriptFile(
      `init x\ndepends on #1\nstatemap implement = in_progress\n${ONE_PASS_BODY}\nend\n`,
    );
    const loaded = await loadFlowScript(file, { title: "t" });
    expect(loaded.flow.entry).toBe("implement");
    expect(loaded.needs).toEqual(["#1"]);
    expect(loaded.stateMap).toEqual({ implement: "in_progress" });
    expect(loaded.scriptPath).toBe(file);
    expect(loaded.hooks).toBeUndefined();
  });

  it("fails loudly on missing files and bad assembly", async () => {
    await expect(loadFlowScript("/no/such/file.b", { title: "t" })).rejects.toThrow(
      /failed to load/,
    );
    const badFile = scriptFile("a:\n  worker pi\n"); // missing onpass
    await expect(loadFlowScript(badFile, { title: "t" })).rejects.toThrow(/onpass/);
  });
});

describe("filing .b deployments through the tracker", () => {
  it("depends on lines become real needs: filed in backlog, promoted on done", async () => {
    const rig = makeRig();
    const dep = await rig.tracker.file({
      title: "prerequisite work",
      flowScript: scriptFile(ONE_PASS),
    });
    const dependent = await rig.tracker.file({
      title: "the deploy",
      flowScript: scriptFile(DEPLOY.replace("depends on #1", `depends on ${dep.ref}`)),
    });
    // backlog until the prerequisite lands; the flow is already assembled+linted
    expect(rig.tracker.get(dependent.ref)).toMatchObject({
      state: "backlog",
      needs: [dep.ref],
      stateReason: `waiting on ${dep.ref}`,
    });

    // finish the prerequisite; the dependent promotes and staffs itself
    const seat = rig.adapter.seat("implement");
    await seat.ready();
    await seat.complete();
    await rig.tracker.settle();
    expect(rig.tracker.get(dep.ref).state).toBe("done");
    expect(rig.tracker.get(dependent.ref).state).not.toBe("backlog");
    const run = rig.tracker.engine.status(dependent.ref);
    expect(Object.keys(run.spec.nodes)).toEqual(["split", "land", "review", "signoff"]);
  });

  it("explicit needs and .b depends merge, deduplicated", async () => {
    const rig = makeRig();
    const dep = await rig.tracker.file({
      title: "other",
      autoStaff: false,
      flowScript: scriptFile(ONE_PASS),
    });
    const t = await rig.tracker.file({
      title: "merged",
      needs: [dep.ref],
      autoStaff: false,
      flowScript: scriptFile(`depends on ${dep.ref}\n${ONE_PASS_BODY}`),
    });
    expect(t.needs).toEqual([dep.ref]);
  });

  it("a .b script can drive a full run end-to-end", async () => {
    const rig = makeRig();
    const t = await rig.tracker.file({
      title: "small fix",
      flowScript: scriptFile(ONE_PASS),
      stateMap: undefined,
    });
    const seat = rig.adapter.seat("implement");
    await seat.ready();
    await seat.complete();
    await rig.tracker.settle();
    expect(rig.tracker.get(t.ref).state).toBe("done");
    expect(rig.tracker.get(t.ref).flowScript).toContain(".b");
  });

  it("recovery reloads .b scripts harmlessly (no hooks, runs unaffected)", async () => {
    const rig = makeRig();
    const t = await rig.tracker.file({ title: "survives reboots", flowScript: scriptFile(ONE_PASS) });
    const seat = rig.adapter.seat("implement");
    await seat.ready();

    const rebooted = makeRig(rig.root);
    await rebooted.tracker.recover();
    expect(rebooted.tracker.hookRefs()).not.toContain(t.ref);
    const seat2 = rebooted.adapter.seat("implement", { attempt: 2 });
    await seat2.ready();
    await seat2.complete();
    await rebooted.tracker.settle();
    expect(rebooted.tracker.get(t.ref).state).toBe("done");
  });
});
