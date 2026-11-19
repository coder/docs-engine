// Groups republish refs by release line, so republish-lines.yml can run one line and its tags at a time.
import { pathToFileURL } from "node:url";

// GitHub refuses a job matrix with more entries than this.
export const MATRIX_LIMIT = 256;

const LINE = /^release\/(\d+)\.(\d+)$/;
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

function parse(ref) {
  if (ref === "main") return { line: "main", patch: -1 };
  const line = LINE.exec(ref);
  if (line) return { line: `${line[1]}.${line[2]}`, patch: -1 };
  const tag = TAG.exec(ref);
  if (tag) return { line: `${tag[1]}.${tag[2]}`, patch: Number(tag[3]) };
  throw new Error(`cannot group ref ${JSON.stringify(ref)}`);
}

const lineKey = (line) => (line === "main" ? [Infinity, 0] : line.split(".").map(Number));

export function groupRefsByLine(refs) {
  const groups = new Map();
  const seen = new Set();
  for (const ref of refs) {
    if (seen.has(ref)) throw new Error(`${ref} is listed twice`);
    seen.add(ref);
    const { line, patch } = parse(ref);
    if (!groups.has(line)) groups.set(line, []);
    groups.get(line).push({ ref, patch });
  }
  const out = [...groups]
    .sort(([a], [b]) => {
      const [am, an] = lineKey(a);
      const [bm, bn] = lineKey(b);
      return bm - am || bn - an;
    })
    .map(([line, entries]) => ({
      line,
      refs: entries.sort((a, b) => a.patch - b.patch).map((e) => e.ref),
    }));
  for (const { line, refs: lineRefs } of out) {
    if (lineRefs.length > MATRIX_LIMIT) {
      throw new Error(`${line} has ${lineRefs.length} refs, more than a matrix holds`);
    }
  }
  if (out.length > MATRIX_LIMIT) throw new Error(`${out.length} lines, more than a matrix holds`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  process.stdout.write(JSON.stringify(groupRefsByLine(JSON.parse(input))));
}
