import path from "node:path";
import {
  FrontmatterError,
  type RewriteContext,
  findIncludeDirectives,
  parseFrontmatter,
  rewriteContent,
} from "@coder/docs-transforms";

/** How many includes deep one page may nest. */
export const MAX_INCLUDE_DEPTH = 8;

/** Total expanded lines one page may reach; bounds include fan-out ("billion laughs"). */
export const MAX_EXPANDED_LINES = 50_000;

/** Total expanded size one page may reach, so a few huge lines cannot slip under the line budget. */
export const MAX_EXPANDED_BYTES = 8 * 1024 * 1024;

/** Where one expanded line came from: a docs-relative file and its 1-based line. */
export interface LineOrigin {
  file: string;
  line: number;
}

/** An include that was not expanded; its line is blanked in the output. */
export interface IncludeProblem {
  /** The file holding the include line. */
  file: string;
  line: number;
  target: string;
  reason: string;
}

export interface ExpandedPage {
  content: string;
  /** One entry per line of `content`. */
  origins: LineOrigin[];
  problems: IncludeProblem[];
}

const posix = path.posix;

// Only the synced corpus is ever read: `files` holds exactly what the provider
// loaded (regular files under docs/, never symlinks), and nothing here touches
// the filesystem, so a path can only name another page of the same version.
function resolveTarget(
  fromFile: string,
  target: string,
  files: ReadonlyMap<string, string>,
): { rel: string } | { reason: string } {
  if (target === "") return { reason: "empty include path" };
  if (target.startsWith("/") || target.includes("\\") || /^[a-z][a-z0-9+.-]*:/i.test(target)) {
    return {
      reason:
        "include paths must be relative to the including file (no leading /, scheme, or backslash)",
    };
  }
  const rel = posix.normalize(posix.join(posix.dirname(fromFile), target));
  if (rel === ".." || rel.startsWith("../")) return { reason: "include path escapes docs/" };
  if (!rel.endsWith(".md")) return { reason: "only .md files can be included" };
  if (!files.has(rel)) return { reason: `no such file in docs/: ${rel}` };
  return { rel };
}

// Rewrites a fragment's relative links, images and source-tree links so they
// resolve from the including file's directory; the sync's own link rewrite
// then treats them exactly like links the page wrote itself.
function rebase(content: string, fragment: string, includer: string): string {
  const fromDir = posix.dirname(includer);
  if (posix.dirname(fragment) === fromDir) return content;
  const relative = (rel: string) => posix.relative(fromDir, rel);
  const ctx: RewriteContext = {
    resolveMd: relative,
    copyImage: relative,
    sourceLink: (repoRel) => posix.relative(posix.join("docs", fromDir), repoRel),
  };
  return rewriteContent(content, fragment, ctx);
}

/**
 * Expand every `<include>path</include>` line in one page, recursively.
 *
 * A path is relative to the file it is written in and must name a `.md` file
 * inside the synced docs tree. An include that is unsafe, missing, cyclic, or
 * nested deeper than `MAX_INCLUDE_DEPTH` is reported and its line blanked.
 * Expansion stops once the page reaches `MAX_EXPANDED_LINES` lines or
 * `MAX_EXPANDED_BYTES` bytes, indentation included, so neither fan-out nor a
 * long include indent can amplify a small page into an unbounded one.
 */
export function expandIncludes(
  page: string,
  content: string,
  files: ReadonlyMap<string, string>,
): ExpandedPage {
  const problems: IncludeProblem[] = [];
  // Each output line is counted once, when produced; includes charge only what they add.
  let totalLines = 0;
  let totalBytes = 0;
  let budgetExceeded = false;

  // Returns true once the page is over budget; only the first crossing is reported.
  const charge = (lines: number, bytes: number, origin: LineOrigin, target: string): boolean => {
    totalLines += lines;
    totalBytes += bytes;
    if (!budgetExceeded && (totalLines > MAX_EXPANDED_LINES || totalBytes > MAX_EXPANDED_BYTES)) {
      budgetExceeded = true;
      problems.push({
        file: origin.file,
        line: origin.line,
        target,
        reason:
          totalLines > MAX_EXPANDED_LINES
            ? `expanded page exceeds ${MAX_EXPANDED_LINES} lines`
            : `expanded page exceeds ${MAX_EXPANDED_BYTES} bytes`,
      });
    }
    return budgetExceeded;
  };

  const emit = (outLines: string[], origins: LineOrigin[], line: string, origin: LineOrigin) => {
    outLines.push(line);
    origins.push(origin);
    charge(1, Buffer.byteLength(line) + 1, origin, "");
  };

  const expand = (file: string, text: string, from: number, stack: string[]) => {
    const lines = text.split("\n");
    const directives = new Map(findIncludeDirectives(text, from).map((d) => [d.index, d]));
    const outLines: string[] = [];
    const origins: LineOrigin[] = [];
    for (let i = from; i < lines.length && !budgetExceeded; i++) {
      const d = directives.get(i);
      if (!d) {
        emit(outLines, origins, lines[i] as string, { file, line: i + 1 });
        continue;
      }
      const refuse = (reason: string) => {
        problems.push({ file, line: i + 1, target: d.target, reason });
        emit(outLines, origins, "", { file, line: i + 1 });
      };
      const resolved = resolveTarget(file, d.target, files);
      if ("reason" in resolved) {
        refuse(resolved.reason);
        continue;
      }
      if (stack.includes(resolved.rel)) {
        refuse(`include cycle: ${[...stack, resolved.rel].join(" -> ")}`);
        continue;
      }
      if (stack.length > MAX_INCLUDE_DEPTH) {
        refuse(`includes nested deeper than ${MAX_INCLUDE_DEPTH}`);
        continue;
      }
      const fragment = files.get(resolved.rel) as string;
      let skip: number;
      try {
        skip = parseFrontmatter(fragment).endLine;
      } catch (err) {
        if (!(err instanceof FrontmatterError)) throw err;
        refuse(`${resolved.rel} has invalid frontmatter: ${err.reason}`);
        continue;
      }
      const inner = expand(resolved.rel, fragment, skip, [...stack, resolved.rel]);
      // A frontmatter-only fragment has no body lines, so there is nothing to emit.
      if (inner.lines.length === 0) continue;
      const joined = inner.lines.join("\n");
      const rebasedText = rebase(joined, resolved.rel, file);
      const rebased = rebasedText.split("\n");
      if (rebased.length > 1 && rebased[rebased.length - 1] === "") {
        rebased.pop();
        inner.origins.pop();
      }
      // Charge the rebase and indent bytes before building the indented lines.
      const indentBytes = Buffer.byteLength(d.indent);
      let added = Buffer.byteLength(rebasedText) - Buffer.byteLength(joined);
      if (indentBytes > 0) for (const line of rebased) if (line !== "") added += indentBytes;
      if (charge(0, added, { file, line: i + 1 }, d.target)) {
        outLines.push("");
        origins.push({ file, line: i + 1 });
        continue;
      }
      for (let k = 0; k < rebased.length; k++) {
        const line = rebased[k] as string;
        outLines.push(line === "" ? "" : `${d.indent}${line}`);
        origins.push(inner.origins[k] as LineOrigin);
      }
    }
    return { lines: outLines, origins };
  };

  if (!content.includes("<include>"))
    return { content, origins: identity(page, content), problems };
  let from: number;
  try {
    from = parseFrontmatter(content).endLine;
  } catch (err) {
    // The sync reports the page's own malformed frontmatter.
    if (!(err instanceof FrontmatterError)) throw err;
    return { content, origins: identity(page, content), problems };
  }
  const head = content.split("\n").slice(0, from);
  const body = expand(page, content, from, [page]);
  return {
    content: [...head, ...body.lines].join("\n"),
    origins: [...identity(page, head.join("\n")).slice(0, from), ...body.origins],
    problems,
  };
}

function identity(file: string, content: string): LineOrigin[] {
  return content.split("\n").map((_, i) => ({ file, line: i + 1 }));
}
