// The authoring grammar for conditional content (decision: DOCS-768), in one
// place so the compile-time rewrite and the authoring-time validator cannot
// drift:
//
//   <div data-cond="premium">...</div>     -> <Gate cond="premium">...</Gate>
//   <div data-feature="<flag>">...</div>   -> <Gate feature="<flag>">...</Gate>
//   <span data-var="access_url"></span>    -> <Var name="access_url" />
//
// `remarkConditionalContent` rewrites exactly what these patterns match.
// Anything close-but-not-matching is not rewritten, and the theme's
// `[data-cond],[data-feature]` rule then hides it: safe, but silent. So the
// sync validates the same grammar against the raw corpus and reports a defect
// the author can act on, instead of letting a page lose a section in the dark.

import { isLicenseTier, LICENSE_TIERS } from "@coder/docs-config";
import { splitAtClosingDiv } from "./mdx-plugins/html-delimiters.js";
import { proseLineMask } from "./transform.js";

/** A gate opener: one marker attribute on a `div`, double-quoted token value. */
export const GATE_OPEN = /^\s*<div\s+data-(cond|feature)="([\w][\w.-]*)"\s*>/i;

// Inline vars: remark parses `<span data-var="x"></span>` as two adjacent
// inline html nodes and the self-closing form as one.
export const VAR_SELF_CLOSED = /^<span\s+data-var="([\w][\w.-]*)"\s*\/>$/i;
export const VAR_OPEN = /^<span\s+data-var="([\w][\w.-]*)"\s*>$/i;
export const VAR_CLOSE = /^<\/span>$/i;

/** Any use of a marker attribute, however malformed. Drives the validator. */
const ANY_MARKER_ATTRIBUTE = /data-(cond|feature|var)\s*=/gi;

/** A conditional-content marker that will not survive the compile step. */
export interface ConditionalMarkerDefect {
  /** 1-based line in the file the author edits. */
  line: number;
  /** The offending tag, trimmed for the report. */
  marker: string;
  /** Why it will not be rewritten, phrased as the fix. */
  reason: string;
}

const GATE_TAG = /^<div\s+data-(cond|feature)="([\w][\w.-]*)"\s*>$/i;
const VAR_TAG = /^<span\s+data-var="([\w][\w.-]*)"\s*\/?>$/i;

// Replace every inline code span on a prose line with spaces, preserving length
// so offsets stay valid. A marker inside backticks is prose about the syntax.
function blankInlineCode(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i];
      i++;
      continue;
    }
    let ticks = 0;
    while (line[i + ticks] === "`") ticks++;
    const close = line.indexOf("`".repeat(ticks), i + ticks);
    if (close === -1) {
      out += line.slice(i);
      break;
    }
    const end = close + ticks;
    out += " ".repeat(end - i);
    i = end;
  }
  return out;
}

// Blank out everything the validator must not read (fenced blocks, inline code)
// while preserving offsets, so a match index still maps to its source position.
function scannableText(content: string): string {
  const mask = proseLineMask(content);
  return content
    .split("\n")
    .map((line, i) => (mask[i] ? blankInlineCode(line) : " ".repeat(line.length)))
    .join("\n");
}

// The tag surrounding `index`, or null when the attribute is loose text.
function enclosingTag(text: string, index: number): { tag: string; start: number } | null {
  const start = text.lastIndexOf("<", index);
  if (start === -1) return null;
  const end = text.indexOf(">", index);
  if (end === -1) return null;
  const tag = text.slice(start, end + 1);
  // A `<` that belongs to an earlier tag means this attribute is not inside one.
  if (tag.slice(1).includes("<")) return null;
  return { tag, start };
}

function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === "\n") line++;
  return line;
}

// Whether the gate opened at `start` is closed by a balancing `</div>`.
// Deliberately implemented on the same shared scanner the rewrite plugins use
// (`splitAtClosingDiv` in mdx-plugins/html-delimiters), not a private regex:
// if the plugin's notion of a `</div>` ever changes (comment awareness, quoted
// attribute values), the validator moves with it instead of silently
// disagreeing about which gates are terminated.
function gateIsTerminated(text: string, start: number): boolean {
  // The slice starts at the gate's own `<div ...>`, which the scanner counts as
  // the +1 the balancing `</div>` must cancel, so the entering depth is 0.
  return splitAtClosingDiv(text.slice(start), 0).closed;
}

const TIERS = LICENSE_TIERS.join(" | ");

/**
 * Find conditional-content markers the compile step will not rewrite.
 *
 * The corpus is public-contributor Markdown, so a marker is easy to get subtly
 * wrong (single quotes, an extra attribute, an unterminated div, a tier that
 * does not exist). Every one of those failures is invisible at runtime: the
 * block is hidden for every reader instead of gated. Returning them lets the
 * sync fail the build with a file and line, the same way it treats a dead link.
 *
 * Markers inside code fences and inline code are examples, not markup, and are
 * ignored.
 */
export function findConditionalMarkerDefects(content: string): ConditionalMarkerDefect[] {
  const text = scannableText(content);
  const defects: ConditionalMarkerDefect[] = [];
  const report = (index: number, marker: string, reason: string): void => {
    defects.push({ line: lineOf(text, index), marker: marker.trim(), reason });
  };

  ANY_MARKER_ATTRIBUTE.lastIndex = 0;
  for (let m = ANY_MARKER_ATTRIBUTE.exec(text); m !== null; m = ANY_MARKER_ATTRIBUTE.exec(text)) {
    const kind = (m[1] as string).toLowerCase();
    const enclosing = enclosingTag(text, m.index);
    if (!enclosing) {
      report(m.index, m[0], "the marker attribute is not inside an HTML tag");
      continue;
    }
    const { tag, start } = enclosing;

    if (kind === "var") {
      const varTag = VAR_TAG.exec(tag);
      if (!varTag) {
        report(
          start,
          tag,
          'a deployment value must be written exactly as <span data-var="name"></span> (or self-closing), with no other attributes',
        );
        continue;
      }
      const rest = text.slice(start + tag.length);
      if (!tag.endsWith("/>") && !/^\s*<\/span>/i.test(rest)) {
        report(
          start,
          tag,
          "a deployment value span must be empty; content between the tags is left as written and the value is not injected",
        );
      }
      continue;
    }

    const gateTag = GATE_TAG.exec(tag);
    if (!gateTag) {
      report(
        start,
        tag,
        `a gate must be written exactly as <div data-${kind}="value"> with no other attributes`,
      );
      continue;
    }
    if (gateTag[1]?.toLowerCase() === "cond" && !isLicenseTier(gateTag[2] as string)) {
      report(
        start,
        tag,
        `unknown license tier ${JSON.stringify(gateTag[2])}; expected one of: ${TIERS}`,
      );
      continue;
    }
    if (!gateIsTerminated(text, start)) {
      report(start, tag, "the gate is never closed by a matching </div>");
    }
  }

  return defects;
}
