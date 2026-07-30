# Bored Assembly (`.b`)

Workflows authored as **assembly**, assembled — not interpreted — into the
same linted `FlowSpec` the engine already executes. A `.b` file is a
line-oriented program: labels, mnemonics, operands, `;;` comments. The
assembler (`src/authoring/basm.ts`) is a pure function `source → FlowSpec`
that runs the **full linter** before handing anything back, so the closed
node algebra (worker / gate / fanout / join), the bounded-loop guarantees
and the "alarms off is not representable" doctrine all hold exactly as they
do for JSON specs and `.mjs` flow scripts. Assembly is a front-end, never
a bypass.

```asm
;; deploy.b — agents in the first round
init    deploy
entry   split
depends on #1                       ;; filed with the ticket as cross-task needs

budget  usd 40                      ;; hard ceilings for the whole run
cast    builder = pi effort=high    ;; named casts, defined before use

split:                              ;; a label opens a node block
  fanout  into=land
  arm     builder "own the backend half"
  arm     builder "own the frontend half"

land:
  join    all-merge
  onpass  done
  onfail  park
end
```

## Using it

```bash
run-of-show lint examples/flows/deploy.b      # assemble + lint
run-of-show asm  examples/flows/deploy.b      # print the compiled JSON spec
run-of-show file --title "ship prefs" \
  --flow-script examples/flows/deploy.b       # file it; .b routes to the assembler
```

`file --flow-script` accepts `.b` alongside `.js/.mjs/.cjs`. A `.b` script
contributes the flow, a `statemap`, and cross-ticket `needs` (from
`depends on`) — but **no hooks**: assembly can't express JavaScript. If you
need a scripted concierge, that's what `.mjs` flow scripts are for.

## Lexical rules

- One instruction per line; blank lines ignored.
- `;;` starts a comment, anywhere outside a string — including glued to a
  token (`onpass done;; go home`).
- Strings are double-quoted with `\"` `\\` `\n` `\t` escapes. `;;` inside a
  string is not a comment.
- Operands are positional or `key=value`; the value may be quoted and glues
  onto the key: `rubric="criteria vs diff"` is one operand.
- Labels are `[A-Za-z_][A-Za-z0-9_-]*:` and open a node block. The block
  runs until the next label or `end`. The kind instruction may ride the
  label line: `implement: worker pi effort=low`.
- Every error is a `BasmError` pinned to a source line.

## Header instructions (before the first label)

| instruction | operands | meaning |
| --- | --- | --- |
| `init` | `<name>` | program name; must be the first instruction, closed by `end` |
| `entry` | `<label>` | where the run starts (default: the first label) |
| `depends on` | `<#ref>[, <#ref>…]` | cross-ticket needs — tracker metadata, not part of the DAG |
| `statemap` | `<label> [=] <state>` | node → board column (one of the eight ticket states) |
| `budget` | `usd <n>` / `wall <s>` / `seats <n>` | `FlowBudget` `{ usd, wallClockS, maxConcurrent }` |
| `supervise` | `lease\|strikes\|overrun\|checkpoint\|ready <n>` | per-run alarm thresholds; linter floors still apply |
| `cast` | `<name> [=] <harness> [model=<m>] [effort=<e>]` | a named cast, defined before use |

## Node instructions

The first instruction in a block sets the kind:

```asm
worker  <cast|harness> [model=…] [effort=…]
gate    human
gate    <cast|harness> [model=…] [effort=…] [rubric="…"]
fanout  into=<label> [isolation=worktree-each|shared]
join    all-merge | first
join    quorum k=<n>
join    judge <cast|harness> [model=…] [effort=…]
```

Body instructions:

| instruction | valid in | meaning |
| --- | --- | --- |
| `arm <cast> ["brief"]` | fanout | one parallel arm (≥ 2 required) |
| `brief "…"` | worker | stage instruction appended to the ticket body |
| `artifact "…"` | worker | expected output path |
| `rubric "…"` | cast gate | the check's rubric (or `rubric="…"` on the gate line) |
| `into <label>` | fanout | the join target (or `into=` on the fanout line) |
| `onpass <label\|done>` | worker, gate, join | pass edge — **required** |
| `onfail <label\|park>` | worker, gate, join | fail edge (default `park`) |
| `visits <n>` | any | re-entry cap (`maxVisits`, default 3) |
| `retries <n>` | worker, fanout | same-visit retries; `0` = one pass, no retries |
| `maxfails <n>` | gate | bounces before it parks anyway (default 2) |

`end` terminates the program; anything after it is an error. A fanout's
only edge is `into=` — arms converge on their join by construction, so
`onpass`/`onfail` are refused inside a fanout block.

## Casts

`cast builder = pi effort=high` binds a name; using it (`worker builder`)
copies the record, and `model=`/`effort=` on the use-site override per
node. An operand that matches no cast name is treated as a bare harness
(`worker codex effort=medium`). A cast named `human` shadows the keyword,
so `gate human` can still mean a cast seat when you need it to.

## The link pass

Edges may forward-reference labels — like an assembler, resolution happens
after the whole program is read. The link pass checks, in order:

1. every label used by `entry`/`statemap` exists;
2. every node has a kind, a rubric (cast gates), a join target and ≥2 arms
   (fanouts), and an `onpass` edge (worker/gate/join);
3. the assembled graph goes through the **full Flow Linter** — unknown
   edges, unreachable nodes, orphaned/shared joins, arm escape, unbounded
   cycles, insane budgets and blocked casts are refused exactly as they are
   for JSON specs.

## A complete example

`examples/flows/deploy.b` — two workers fan out on isolated branches, an
all-merge join lands their diffs, a review gate loops back to the fanout
(bounded by visit caps), and a human gate signs the deploy:

```asm
split:
  fanout  into=land
  arm     builder "own the backend half of the deploy"
  arm     builder "own the frontend half of the deploy"
land:
  join    all-merge
  onpass  review
review:
  gate    reviewer rubric="criteria-vs-diff on the joined diff"
  onpass  signoff
  onfail  split                     ;; bounded rework — visit caps fence the loop
signoff:
  gate    human
  onpass  done
```

See also `examples/flows/one-pass.b` for the minimal program.
