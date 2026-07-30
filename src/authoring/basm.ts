/**
 * Bored Assembly (.b) — workflows authored as assembly, not JSON or
 * JavaScript. A `.b` file is a line-oriented program — labels, mnemonics,
 * operands, `;;` comments — that *assembles* to the exact same linted
 * FlowSpec the engine already executes. The closed node algebra is
 * unchanged: `worker`, `gate`, `fanout`, `join` are the only node kinds,
 * every edge is pass/fail data, and the assembler runs the full linter
 * before handing back a spec, so an unbounded or malformed graph never
 * leaves the assembler.
 *
 *   ;; deploy.b
 *   init    deploy
 *   entry   split
 *   depends on #1                     ;; cross-ticket needs, filed with the ticket
 *
 *   budget  usd 40                    ;; hard ceilings for the whole run
 *   cast    builder = pi effort=high  ;; named casts, defined before use
 *
 *   split:                            ;; a label opens a node block
 *     fanout  into=land
 *     arm     builder "own the backend half"
 *     arm     builder "own the frontend half"
 *
 *   land:
 *     join    all-merge
 *     onpass  done
 *     onfail  park
 *   end
 *
 * Grammar (one instruction per line, `;;` comments to end of line):
 *
 *   header (before the first label):
 *     init <name>                          first instruction; closed by `end`
 *     entry <label>                        default: the first label
 *     depends on <#ref>[, <#ref>…]         tracker needs (not part of the DAG)
 *     statemap <label> [=] <ticket-state>  node → board column
 *     budget usd|wall|seats <n>            FlowBudget { usd, wallClockS, maxConcurrent }
 *     supervise lease|strikes|overrun|checkpoint|ready <n>
 *     cast <name> [=] <harness> [model=<m>] [effort=low|medium|high|xhigh]
 *
 *   node blocks — `<label>:` then body instructions until the next label:
 *     worker <cast|harness> [model=…] [effort=…]
 *     gate human
 *     gate <cast|harness> [model=…] [effort=…] [rubric="…"]
 *     fanout into=<label> [isolation=worktree-each|shared]
 *     join all-merge | join first | join quorum k=<n> | join judge <cast|harness>
 *     arm <cast|harness> ["brief"]         fanout bodies only
 *     brief "…" | artifact "…"             worker bodies only
 *     rubric "…"                           cast-gate bodies only
 *     onpass <label|done>                  required on worker/gate/join
 *     onfail <label|park>                  default: park
 *     visits <n> | retries <n> | maxfails <n>
 *
 *   end                                  terminates the program
 *
 * Strings are double-quoted with \" \\ \n \t escapes; `;;` inside a string
 * is not a comment. Casts must be defined before use; node labels may be
 * forward-referenced by edges (the linker — the linter — resolves them
 * after the whole program is read, exactly like an assembler's second
 * pass). A cast named "human" shadows the keyword, so `gate human` can
 * still mean a cast seat when you need it to.
 */
import type { LintOptions } from "../spec/lint.js";
import type {
  Effort,
  FanoutArm,
  FlowBudget,
  FlowSpec,
  HarnessSpec,
  JoinStrategy,
  SuperviseSpec,
} from "../spec/types.js";
import { TICKET_STATES, type TicketState } from "../tracker/ticket.js";
import { flow } from "./builder.js";

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh"];
const REF_RE = /^#\d+(\.\d+)?$/;
const LABEL_RE = /^[A-Za-z_][A-Za-z0-9_-]*:$/;

/** A parse error, always pinned to a source line. */
export class BasmError extends Error {
  readonly line: number;
  constructor(line: number, message: string) {
    super(`line ${line}: ${message}`);
    this.name = "BasmError";
    this.line = line;
  }
}

export interface BasmProgram {
  /** from `init <name>`; undefined for anonymous programs */
  name?: string;
  /** the assembled, linted flow — ready to file */
  flow: FlowSpec;
  /** cross-ticket dependencies from `depends on` lines (tracker metadata) */
  needs?: string[];
  /** node → board column, from `statemap` lines */
  stateMap?: Record<string, TicketState>;
}

// ── the lexer ─────────────────────────────────────────────────────────────

interface Tok {
  text: string;
  quoted: boolean;
}

interface Line {
  n: number;
  toks: Tok[];
}

function lex(source: string): Line[] {
  const out: Line[] = [];
  const raw = source.split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    const toks = tokenize(raw[i]!, i + 1);
    if (toks.length) out.push({ n: i + 1, toks });
  }
  return out;
}

/** Split one source line into tokens; ";;" starts a comment outside strings. */
function tokenize(s: string, n: number): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    if (c === " " || c === "\t") {
      i++;
      continue;
    }
    if (c === ";" && s[i + 1] === ";") break; // comment to end of line
    let text = "";
    // "quoted" marks tokens that START with a quote — so a glued key=value
    // pair (rubric="a b") still splits on "=" while a bare quoted string
    // ("a=b") stays positional.
    const quoted = s[i] === '"';
    while (i < s.length && s[i] !== " " && s[i] !== "\t") {
      const ch = s[i]!;
      if (ch === ";" && s[i + 1] === ";") {
        i = s.length; // comment glued to a token: `onpass done;; go home`
        break;
      }
      if (ch === '"') {
        i++;
        let closed = false;
        while (i < s.length) {
          const q = s[i]!;
          if (q === "\\") {
            const next = s[i + 1];
            if (next === "n") text += "\n";
            else if (next === "t") text += "\t";
            else if (next === '"') text += '"';
            else if (next === "\\") text += "\\";
            else throw new BasmError(n, `bad escape "\\${next ?? ""}" in string`);
            i += 2;
            continue;
          }
          if (q === '"') {
            closed = true;
            i++;
            break;
          }
          text += q;
          i++;
        }
        if (!closed) throw new BasmError(n, "unterminated string");
        continue;
      }
      text += ch;
      i++;
    }
    if (text.length > 0 || quoted) out.push({ text, quoted });
  }
  return out;
}

// ── operand helpers ───────────────────────────────────────────────────────

/** Split operands into positionals and key=value pairs (validated keys). */
function splitOperands(
  toks: Tok[],
  n: number,
  allowed: readonly string[],
): { pos: Tok[]; kv: Map<string, string> } {
  const pos: Tok[] = [];
  const kv = new Map<string, string>();
  for (const t of toks) {
    const eq = t.text.indexOf("=");
    if (!t.quoted && eq > 0) {
      const key = t.text.slice(0, eq);
      const val = t.text.slice(eq + 1);
      if (!allowed.includes(key)) {
        throw new BasmError(n, `unknown option "${key}" (expected one of: ${allowed.join(", ")})`);
      }
      if (kv.has(key)) throw new BasmError(n, `duplicate option "${key}"`);
      if (val === "") throw new BasmError(n, `option "${key}" needs a value`);
      kv.set(key, val);
    } else {
      pos.push(t);
    }
  }
  return { pos, kv };
}

function oneValue(toks: Tok[], what: string, n: number): string {
  if (toks.length !== 1) {
    throw new BasmError(n, `${what} takes exactly one value (quote it if it has spaces)`);
  }
  return toks[0]!.text;
}

function parseCount(toks: Tok[], what: string, n: number, min: number): number {
  const text = oneValue(toks, what, n);
  if (!/^\d+$/.test(text)) throw new BasmError(n, `${what} must be a whole number, got "${text}"`);
  const v = Number(text);
  if (v < min) throw new BasmError(n, `${what} must be ≥ ${min}, got ${v}`);
  return v;
}

function parseAmount(text: string, what: string, n: number): number {
  if (!/^\d+(\.\d+)?$/.test(text) || Number(text) <= 0) {
    throw new BasmError(n, `${what} must be a positive number, got "${text}"`);
  }
  return Number(text);
}

/** Resolve a cast operand: a named cast (kv overrides allowed) or a bare harness. */
function resolveCast(
  nameTok: Tok,
  kv: Map<string, string>,
  n: number,
  casts: Map<string, HarnessSpec>,
): HarnessSpec {
  const named = casts.get(nameTok.text);
  const cast: HarnessSpec = named ? { ...named } : { harness: nameTok.text };
  const model = kv.get("model");
  if (model !== undefined) cast.model = model;
  const effort = kv.get("effort");
  if (effort !== undefined) {
    if (!EFFORTS.includes(effort as Effort)) {
      throw new BasmError(n, `bad effort "${effort}" (low|medium|high|xhigh)`);
    }
    cast.effort = effort as Effort;
  }
  return cast;
}

// ── node accumulation ─────────────────────────────────────────────────────

type NodeKindName = "worker" | "gate" | "fanout" | "join";

interface NodeAcc {
  id: string;
  line: number;
  kind?: NodeKindName;
  cast?: HarnessSpec;
  human?: boolean;
  rubric?: string;
  brief?: string;
  artifact?: string;
  arms: FanoutArm[];
  isolation?: "worktree-each" | "shared";
  into?: string;
  strategy?: JoinStrategy;
  quorumK?: number;
  onPass?: string;
  onFail?: string;
  maxVisits?: number;
  retries?: number;
  maxFails?: number;
}

// ── the assembler ─────────────────────────────────────────────────────────

/**
 * Assemble a `.b` program into a linted FlowSpec. Pure: no I/O, no clock,
 * no randomness — the same source always assembles to the same spec.
 * Throws BasmError (line-numbered) for syntax/operand errors and the
 * linter's Error (every issue listed) for graph-level refusals.
 */
export function assembleBasm(source: string, lintOpts?: LintOptions): BasmProgram {
  const lines = lex(source);
  const casts = new Map<string, HarnessSpec>();
  const nodes: NodeAcc[] = [];
  const labelLines = new Map<string, number>();

  let cur: NodeAcc | null = null;
  let name: string | undefined;
  let entry: string | undefined;
  let entryLine = 0;
  let needs: string[] | undefined;
  let stateMap: Record<string, TicketState> | undefined;
  const stateMapLines = new Map<string, number>();
  const budget: FlowBudget = {};
  let budgetSeen = false;
  const supervise: SuperviseSpec = {};
  let superviseSeen = false;
  let sawAny = false;
  let ended = false;
  let lastLine = 1;

  const closeNode = () => {
    if (cur) {
      nodes.push(cur);
      cur = null;
    }
  };

  for (const { n, toks } of lines) {
    lastLine = n;
    let head = toks[0]!;
    let rest = toks.slice(1);

    if (ended) throw new BasmError(n, "content after end — the program is over");

    // A label opens a node block; the kind instruction may ride the same line.
    if (!head.quoted && LABEL_RE.test(head.text)) {
      closeNode();
      const id = head.text.slice(0, -1);
      const first = labelLines.get(id);
      if (first !== undefined) {
        throw new BasmError(n, `duplicate label "${id}" (first defined on line ${first})`);
      }
      labelLines.set(id, n);
      cur = { id, line: n, arms: [] };
      sawAny = true;
      if (rest.length === 0) continue;
      head = rest[0]!;
      rest = rest.slice(1);
    }

    const op = head.text;

    if (cur === null) {
      // ── header instructions ──────────────────────────────────────────
      sawAny = true;
      switch (op) {
        case "init": {
          if (name !== undefined || nodes.length > 0 || sawAnyHeader()) {
            throw new BasmError(n, "init must be the first instruction of the program");
          }
          name = oneValue(rest, "init", n);
          break;
        }
        case "end":
          ended = true;
          break;
        case "entry":
          entry = oneValue(rest, "entry", n);
          entryLine = n;
          break;
        case "depends": {
          if (rest[0]?.text !== "on") throw new BasmError(n, 'expected "depends on <#ref>…"');
          const refs = rest
            .slice(1)
            .flatMap((t) => t.text.split(","))
            .map((r) => r.trim())
            .filter((r) => r.length > 0);
          if (refs.length === 0) throw new BasmError(n, "depends on needs at least one #ref");
          for (const r of refs) {
            if (!REF_RE.test(r)) throw new BasmError(n, `bad ticket ref "${r}" (expected #N or #N.x)`);
          }
          needs = [...(needs ?? []), ...refs];
          break;
        }
        case "statemap": {
          const filtered = rest.filter((t) => t.text !== "=");
          if (filtered.length !== 2) {
            throw new BasmError(n, "expected \"statemap <label> = <ticket-state>\"");
          }
          const [labelTok, stateTok] = filtered as [Tok, Tok];
          if (!TICKET_STATES.includes(stateTok.text as TicketState)) {
            throw new BasmError(
              n,
              `bad ticket state "${stateTok.text}" (${TICKET_STATES.join("|")})`,
            );
          }
          stateMap = { ...(stateMap ?? {}), [labelTok.text]: stateTok.text as TicketState };
          stateMapLines.set(labelTok.text, n);
          break;
        }
        case "budget": {
          if (rest.length !== 2) throw new BasmError(n, "expected \"budget usd|wall|seats <n>\"");
          const key = rest[0]!.text;
          const val = rest[1]!.text;
          if (key === "usd") budget.usd = parseAmount(val, "budget usd", n);
          else if (key === "wall") budget.wallClockS = parseCount([rest[1]!], "budget wall", n, 1);
          else if (key === "seats") budget.maxConcurrent = parseCount([rest[1]!], "budget seats", n, 1);
          else throw new BasmError(n, `unknown budget key "${key}" (usd|wall|seats)`);
          budgetSeen = true;
          break;
        }
        case "supervise": {
          if (rest.length !== 2) {
            throw new BasmError(n, "expected \"supervise lease|strikes|overrun|checkpoint|ready <n>\"");
          }
          const key = rest[0]!.text;
          const val = rest[1]!.text;
          if (key === "lease") supervise.leaseS = parseCount([rest[1]!], "supervise lease", n, 1);
          else if (key === "strikes") supervise.quietStrikes = parseCount([rest[1]!], "supervise strikes", n, 1);
          else if (key === "overrun") supervise.overrunFactor = parseAmount(val, "supervise overrun", n);
          else if (key === "checkpoint") supervise.checkpointS = parseCount([rest[1]!], "supervise checkpoint", n, 1);
          else if (key === "ready") supervise.readyS = parseCount([rest[1]!], "supervise ready", n, 1);
          else throw new BasmError(n, `unknown supervise key "${key}" (lease|strikes|overrun|checkpoint|ready)`);
          superviseSeen = true;
          break;
        }
        case "cast": {
          // cast <name> [=] <harness> [model=<m>] [effort=<e>]
          const body = rest.filter((t) => t.text !== "=");
          if (body.length < 2) throw new BasmError(n, 'expected "cast <name> = <harness> [options]"');
          const castName = body[0]!.text;
          if (casts.has(castName)) throw new BasmError(n, `cast "${castName}" is already defined`);
          const { pos, kv } = splitOperands(body.slice(1), n, ["model", "effort"]);
          if (pos.length !== 1) throw new BasmError(n, `cast "${castName}" needs exactly one harness`);
          casts.set(castName, resolveCast(pos[0]!, kv, n, casts));
          break;
        }
        default:
          throw new BasmError(
            n,
            `unknown instruction "${op}" — a program starts with init/entry/depends/statemap/budget/supervise/cast or a label:`,
          );
      }
      continue;
    }

    // ── node-body instructions ───────────────────────────────────────────
    const setKind = (kind: NodeKindName) => {
      if (cur!.kind !== undefined) {
        throw new BasmError(n, `node "${cur!.id}" already has kind "${cur!.kind}"`);
      }
      cur!.kind = kind;
    };

    switch (op) {
      case "worker": {
        setKind("worker");
        const { pos, kv } = splitOperands(rest, n, ["model", "effort"]);
        if (pos.length !== 1) throw new BasmError(n, "worker needs exactly one cast (a named cast or a harness)");
        cur.cast = resolveCast(pos[0]!, kv, n, casts);
        break;
      }
      case "gate": {
        setKind("gate");
        const { pos, kv } = splitOperands(rest, n, ["model", "effort", "rubric"]);
        if (pos.length !== 1) throw new BasmError(n, 'gate needs "human" or one cast');
        if (pos[0]!.text === "human" && !casts.has("human")) {
          if (kv.size > 0) throw new BasmError(n, "a human gate takes no model/effort/rubric");
          cur.human = true;
        } else {
          cur.cast = resolveCast(pos[0]!, kv, n, casts);
          const rubric = kv.get("rubric");
          if (rubric !== undefined) cur.rubric = rubric;
        }
        break;
      }
      case "fanout": {
        setKind("fanout");
        const { pos, kv } = splitOperands(rest, n, ["into", "isolation"]);
        if (pos.length > 0) throw new BasmError(n, "fanout takes options only: into=<label> [isolation=…]");
        const into = kv.get("into");
        if (into !== undefined) cur.into = into;
        const iso = kv.get("isolation");
        if (iso !== undefined) {
          if (iso !== "worktree-each" && iso !== "shared") {
            throw new BasmError(n, `bad isolation "${iso}" (worktree-each|shared)`);
          }
          cur.isolation = iso;
        }
        break;
      }
      case "join": {
        setKind("join");
        const { pos, kv } = splitOperands(rest, n, ["k", "model", "effort"]);
        const strat = pos[0]?.text;
        switch (strat) {
          case "all-merge":
          case "first":
            if (pos.length !== 1) throw new BasmError(n, `join ${strat} takes no further operands`);
            cur.strategy = strat;
            break;
          case "quorum": {
            const k = kv.get("k");
            if (k === undefined) throw new BasmError(n, "join quorum needs k=<n>");
            if (!/^\d+$/.test(k) || Number(k) < 1) throw new BasmError(n, `bad quorum k "${k}"`);
            cur.strategy = "quorum";
            cur.quorumK = Number(k);
            break;
          }
          case "judge": {
            if (pos.length !== 2) throw new BasmError(n, "join judge needs a cast (join judge <cast>)");
            cur.strategy = { judge: resolveCast(pos[1]!, kv, n, casts) };
            break;
          }
          default:
            throw new BasmError(n, `unknown join strategy "${strat ?? ""}" (all-merge|first|quorum|judge)`);
        }
        break;
      }
      case "arm": {
        if (cur.kind !== "fanout") throw new BasmError(n, "arm is only valid inside a fanout node");
        const { pos, kv } = splitOperands(rest, n, ["model", "effort"]);
        if (pos.length < 1 || pos.length > 2) {
          throw new BasmError(n, 'expected arm <cast> ["brief"]');
        }
        const arm: FanoutArm = { cast: resolveCast(pos[0]!, kv, n, casts) };
        if (pos[1] !== undefined) arm.brief = pos[1].text;
        cur.arms.push(arm);
        break;
      }
      case "brief":
        if (cur.kind !== "worker") throw new BasmError(n, "brief is only valid on a worker node");
        cur.brief = oneValue(rest, "brief", n);
        break;
      case "artifact":
        if (cur.kind !== "worker") throw new BasmError(n, "artifact is only valid on a worker node");
        cur.artifact = oneValue(rest, "artifact", n);
        break;
      case "rubric":
        if (cur.kind !== "gate" || cur.human) {
          throw new BasmError(n, "rubric is only valid on a cast gate");
        }
        cur.rubric = oneValue(rest, "rubric", n);
        break;
      case "into":
        if (cur.kind !== "fanout") throw new BasmError(n, "into is only valid on a fanout node");
        cur.into = oneValue(rest, "into", n);
        break;
      case "onpass":
        if (cur.kind === "fanout") throw new BasmError(n, "a fanout's only edge is into=<join>");
        cur.onPass = oneValue(rest, "onpass", n);
        break;
      case "onfail":
        if (cur.kind === "fanout") throw new BasmError(n, "a fanout's only edge is into=<join>");
        cur.onFail = oneValue(rest, "onfail", n);
        break;
      case "visits":
        cur.maxVisits = parseCount(rest, "visits", n, 1);
        break;
      case "retries":
        if (cur.kind === "gate" || cur.kind === "join") {
          throw new BasmError(n, "retries is only valid on worker and fanout nodes");
        }
        cur.retries = parseCount(rest, "retries", n, 0); // 0 = "one pass, no retries" (§2.2)
        break;
      case "maxfails":
        if (cur.kind !== "gate") throw new BasmError(n, "maxfails is only valid on a gate node");
        cur.maxFails = parseCount(rest, "maxfails", n, 1);
        break;
      case "end":
        closeNode();
        ended = true;
        break;
      default:
        throw new BasmError(
          n,
          `unknown instruction "${op}" in node "${cur.id}" — expected worker/gate/fanout/join, arm, brief, artifact, rubric, onpass, onfail, visits, retries or maxfails`,
        );
    }
  }
  closeNode();

  // ── link (second pass) ─────────────────────────────────────────────────
  if (!sawAny || nodes.length === 0) {
    throw new BasmError(lastLine, "empty program — define at least one node (a label: block)");
  }
  if (name !== undefined && !ended) {
    throw new BasmError(lastLine, `init ${name} is never closed — add "end"`);
  }
  if (entry !== undefined && !labelLines.has(entry)) {
    throw new BasmError(entryLine, `entry "${entry}" is not a label in this program`);
  }
  for (const [stateNode] of Object.entries(stateMap ?? {})) {
    if (!labelLines.has(stateNode)) {
      throw new BasmError(
        stateMapLines.get(stateNode) ?? lastLine,
        `statemap references unknown label "${stateNode}"`,
      );
    }
  }

  const builder = flow();
  if (entry !== undefined) builder.entry(entry);
  for (const acc of nodes) {
    switch (acc.kind) {
      case undefined:
        throw new BasmError(
          acc.line,
          `node "${acc.id}" has no kind — the first instruction in a block must be worker, gate, fanout or join`,
        );
      case "worker":
        if (acc.onPass === undefined) {
          throw new BasmError(acc.line, `worker "${acc.id}" needs an onpass edge (onpass <label|done>)`);
        }
        builder.worker(acc.id, {
          cast: acc.cast!,
          ...(acc.brief !== undefined ? { brief: acc.brief } : {}),
          ...(acc.artifact !== undefined ? { artifact: acc.artifact } : {}),
          onPass: acc.onPass,
          ...(acc.onFail !== undefined ? { onFail: acc.onFail } : {}),
          ...(acc.maxVisits !== undefined ? { maxVisits: acc.maxVisits } : {}),
          ...(acc.retries !== undefined ? { retries: acc.retries } : {}),
        });
        break;
      case "gate": {
        if (acc.onPass === undefined) {
          throw new BasmError(acc.line, `gate "${acc.id}" needs an onpass edge (onpass <label|done>)`);
        }
        let by: "human" | { cast: HarnessSpec; rubric: string };
        if (acc.human) {
          by = "human";
        } else {
          if (acc.rubric === undefined) {
            throw new BasmError(
              acc.line,
              `gate "${acc.id}" needs a rubric (rubric="…" on the gate line or a rubric line after it)`,
            );
          }
          by = { cast: acc.cast!, rubric: acc.rubric };
        }
        builder.gate(acc.id, {
          by,
          onPass: acc.onPass,
          ...(acc.onFail !== undefined ? { onFail: acc.onFail } : {}),
          ...(acc.maxFails !== undefined ? { maxFails: acc.maxFails } : {}),
          ...(acc.maxVisits !== undefined ? { maxVisits: acc.maxVisits } : {}),
        });
        break;
      }
      case "fanout":
        if (acc.into === undefined) {
          throw new BasmError(acc.line, `fanout "${acc.id}" needs a join target (into=<label>)`);
        }
        if (acc.arms.length < 2) {
          throw new BasmError(acc.line, `fanout "${acc.id}" needs at least two arms`);
        }
        builder.fanout(acc.id, {
          arms: acc.arms,
          ...(acc.isolation !== undefined ? { isolation: acc.isolation } : {}),
          join: acc.into,
          ...(acc.maxVisits !== undefined ? { maxVisits: acc.maxVisits } : {}),
          ...(acc.retries !== undefined ? { retries: acc.retries } : {}),
        });
        break;
      case "join":
        if (acc.onPass === undefined) {
          throw new BasmError(acc.line, `join "${acc.id}" needs an onpass edge (onpass <label|done>)`);
        }
        builder.join(acc.id, {
          strategy: acc.strategy!,
          ...(acc.quorumK !== undefined ? { quorumK: acc.quorumK } : {}),
          onPass: acc.onPass,
          ...(acc.onFail !== undefined ? { onFail: acc.onFail } : {}),
          ...(acc.maxVisits !== undefined ? { maxVisits: acc.maxVisits } : {}),
        });
        break;
    }
  }
  if (budgetSeen) builder.budget(budget);
  if (superviseSeen) builder.supervise(supervise);

  // build() runs the full linter — assembly is a front-end, never a bypass.
  const spec = builder.build(lintOpts);
  return {
    ...(name !== undefined ? { name } : {}),
    flow: spec,
    ...(needs !== undefined ? { needs } : {}),
    ...(stateMap !== undefined ? { stateMap } : {}),
  };

  function sawAnyHeader(): boolean {
    return (
      entry !== undefined ||
      needs !== undefined ||
      stateMap !== undefined ||
      budgetSeen ||
      superviseSeen ||
      casts.size > 0 ||
      ended
    );
  }
}
