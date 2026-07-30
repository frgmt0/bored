// TEMPORARY reviewer probe — deleted before the review ends. Not part of the tree.
import { assembleBasm } from "./src/authoring/basm.js";

const FANOUT = (extra: string) =>
  `s:\n  fanout into=j\n  arm pi\n  arm pi\nj:\n  join all-merge${extra}\n  onpass done\n`;

const cases: [string, string][] = [
  ["duplicate entry — full lint message", "entry a\nentry b\na:\n  worker pi\n  onpass done\nb:\n  worker pi\n  onpass done\n"],
  ["duplicate statemap, both valid states", "statemap a = todo\nstatemap a = in_progress\na:\n  worker pi\n  onpass done\n"],
  ["stray k= on all-merge in a VALID graph", FANOUT(" k=3")],
  ["stray model= on all-merge in a VALID graph", FANOUT(" model=xyz")],
  ["label named done — full lint message", "a:\n  worker pi\n  onpass done\ndone:\n  worker pi\n  onpass done\n"],
  ["duplicate onpass — which wins", "a:\n  worker pi\n  onpass done\n  onpass b\nb:\n  worker pi\n  onpass done\n"],
  ["duplicate brief — which wins", 'a:\n  worker pi\n  brief "first"\n  brief "second"\n  onpass done\n'],
  ["retries dropped on gate", "a:\n  retries 3\n  gate human\n  onpass done\n"],
  ["retries AFTER gate line", "a:\n  gate human\n  retries 3\n  onpass done\n"],
  ["unterminated string", 'a:\n  worker pi\n  brief "oops\n  onpass done\n'],
  ["bad escape", 'a:\n  worker pi\n  brief "a\\qb"\n  onpass done\n'],
  ["comment-only program", ";; nothing here\n"],
  ["tabs as indentation", "a:\n\tworker pi\n\tonpass done\n"],
];

for (const [label, src] of cases) {
  try {
    const p = assembleBasm(src);
    const n = p.flow.nodes as Record<string, unknown>;
    console.log(
      `OK   ${label}\n     entry=${p.flow.entry} statemap=${JSON.stringify(p.stateMap)}\n     nodes=${JSON.stringify(n)}`,
    );
  } catch (e) {
    console.log(`ERR  ${label}\n     ${(e as Error).message.replace(/\n/g, "\n     ")}`);
  }
}
