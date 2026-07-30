import { assembleBasm, BasmError } from "./src/authoring/basm.js";
const cases: [string, string][] = [
  ["statemap line no", "statemap ghost = todo\na:\n  worker pi\n  onpass done\n"],
  ["statemap line 3", "init x\n\nstatemap ghost = todo\na:\n  worker pi\n  onpass done\nend\n"],
  ["quorum extra pos", "a:\n  join quorum extra k=2\n  onpass done\n"],
  ["onpass before fanout", "a:\n  onpass done\n  fanout into=b\n  arm pi\n  arm pi\nb:\n  join first\n  onpass done\n"],
  ["dup entry", "entry a\nentry b\na:\n  worker pi\n  onpass done\nb:\n  worker pi\n  onpass done\n"],
  ["dup statemap key", "statemap a = todo\nstatemap a = doing\na:\n  worker pi\n  onpass done\n"],
  ["dup budget", "budget usd 5\nbudget usd 9\na:\n  worker pi\n  onpass done\n"],
  ["empty quoted brief", 'a:\n  worker pi\n  brief ""\n  onpass done\n'],
  ["arm no kind", "a:\n  arm pi\n"],
  ["maxfails before gate", 'a:\n  maxfails 2\n  gate pi rubric="r"\n  onpass done\n'],
  ["bare quote token", 'a:\n  worker "pi"\n  onpass done\n'],
  ["equals only statemap", "statemap = = todo\na:\n  worker pi\n  onpass done\n"],
  ["kv empty val", "a:\n  worker pi model=\n  onpass done\n"],
  ["tab indent", "a:\n\tworker pi\n\tonpass done\n"],
  ["crlf", "a:\r\n  worker pi\r\n  onpass done\r\n"],
  ["label same line kind", "a: worker pi\n  onpass done\n"],
  ["join judge kv", "a:\n  join judge pi effort=high\n  onpass done\n"],
  ["neg visits", "a:\n  worker pi\n  visits -1\n  onpass done\n"],
  ["huge visits", "a:\n  worker pi\n  visits 99999999999999999999\n  onpass done\n"],
  ["retries no kind", "a:\n  retries 2\n  gate pi rubric=\"r\"\n  onpass done\n"],
  ["into line on worker", "a:\n  worker pi\n  into b\n  onpass done\n"],
];
for (const [nameC, src] of cases) {
  try {
    const p = assembleBasm(src);
    console.log(`OK   ${nameC}: nodes=${Object.keys(p.flow.nodes).length} entry=${p.flow.entry}`);
  } catch (e) {
    const kind = e instanceof BasmError ? "BASM" : (e as Error).constructor.name;
    console.log(`${kind.padEnd(4)} ${nameC}: ${(e as Error).message.split("\n")[0].slice(0, 110)}`);
  }
}
