// Pure string transforms for the docs sync: fence-aware line scanning,
// frontmatter/title extraction, and link rewriting. No I/O, no side effects.
import { posix } from "node:path";
import { IMAGE_EXTENSIONS } from "@coder/docs-config";
import { frontmatter as parseYamlFrontmatter } from "fumadocs-core/content/md/frontmatter";
import GithubSlugger from "github-slugger";
import { fromMarkdown } from "mdast-util-from-markdown";
import {
  PLAINTEXT_ELEMENT,
  isRawTextElement,
  tagTerminator,
} from "./mdx-plugins/html-delimiters.js";
import type { MdastNode } from "./mdx-plugins/mdast.js";
import {
  classicHeadingId,
  classicHeadingText,
  remarkClassicHeadingIds,
  visitHeadings,
} from "./mdx-plugins/remark-classic-heading-ids.js";
import { safeHeadingId } from "./mdx-plugins/remark-safe-heading-ids.js";
import { trimSlashes, trimTrailingSlashes } from "./slashes.js";

// The asset-extension set (images and videos) comes from the shared
// @coder/docs-config contract so this link rewriter and the content loader
// never disagree on what is a copied asset.
const IMAGE_EXT = new Set(IMAGE_EXTENSIONS);

const LANG_ALIAS: Record<string, string> = {
  env: "ini",
  dotenv: "ini",
  pwsh: "powershell",
};

export function slugSegment(seg: string): string {
  // Case and underscores survive: production URLs are the source filenames
  // verbatim (/about/contributing/CODE_OF_CONDUCT, /reference/cli/tokens_create),
  // and the engine ships no redirect layer yet, so normalizing either breaks
  // URL parity. Separator characters still collapse to dashes.
  const s = seg
    .replace(/\.md$/i, "")
    .replace(/[^a-zA-Z0-9_]+/g, "-")
    .replace(/^-|-$/g, "");
  return s || "page";
}

export function isIndexFile(base: string): boolean {
  return /^(index|readme)\.md$/i.test(base);
}

export function normalizeManifestPath(p: string | undefined): string {
  return (p || "").replace(/^\.\//, "").replace(/^\//, "");
}

export function titleCase(s: string): string {
  return s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function lastSeg(route: string): string {
  const i = route.lastIndexOf("/");
  return i === -1 ? route : route.slice(i + 1);
}

interface FenceState {
  inFence: boolean;
  marker: string;
  markerLen: number;
}

interface FenceMatch {
  indent: string;
  marker: string;
  space: string;
  info: string;
  rest: string;
}

interface FenceScan {
  match: FenceMatch | null;
  opening: boolean;
  next: FenceState;
}

interface StepResult {
  plain: FenceState;
  quoted: FenceState;
  fenced: boolean;
  delim: boolean;
  opening: boolean;
  quotedDelim: boolean;
  match: FenceMatch | null;
}

interface LineInfo {
  index: number;
  prose: boolean;
  htmlBlock: boolean;
  delim: boolean;
  opening: boolean;
  quoted: boolean;
  match: FenceMatch | null;
}

// Track fenced-code state one line at a time; stepFence adds blockquote awareness.
// Split a fence line into indent, marker, space, info word and rest, one
// unambiguous run at a time so the scan stays linear.
function matchFence(line: string): FenceMatch | null {
  const open = /^(\s*)(```+|~~~+)/.exec(line);
  if (!open) return null;
  const afterMarker = line.slice(open[0].length);
  const space = (/^\s*/.exec(afterMarker) as RegExpExecArray)[0];
  const afterSpace = afterMarker.slice(space.length);
  const info = (/^[^\s`]*/.exec(afterSpace) as RegExpExecArray)[0];
  const rest = afterSpace.slice(info.length);
  // A trailing \r (a line split on \n alone still carries it) is not a cut;
  // any other line terminator inside rest means the info word isn't real.
  const restBeforeCr = rest.endsWith("\r") ? rest.slice(0, -1) : rest;
  if (/[\n\r\u2028\u2029]/.test(restBeforeCr)) return null;
  return { indent: open[1] as string, marker: open[2] as string, space, info, rest };
}

function fenceScan(line: string, state: FenceState): FenceScan {
  const match = matchFence(line);
  if (!match) return { match: null, opening: false, next: state };
  if (!state.inFence) {
    const marker = match.marker;
    return {
      match,
      opening: true,
      next: { inFence: true, marker: marker[0] as string, markerLen: marker.length },
    };
  }
  // CommonMark close: same marker char, run at least as long as the opener, no info string.
  const marker = match.marker;
  if (marker[0] === state.marker && marker.length >= state.markerLen && !match.info) {
    return {
      match,
      opening: false,
      next: { inFence: false, marker: "", markerLen: 0 },
    };
  }
  return { match, opening: false, next: state };
}

// Advance fence state one line, tracking top-level (plain) and blockquoted (quoted)
// fences. A blockquoted delimiter's match omits the ">" prefix; do not rebuild the
// line from it.
function stepFence(line: string, plain: FenceState, quoted: FenceState): StepResult {
  let quotedState = quoted;
  if (!plain.inFence) {
    const quote = /^(\s*>)+\s?/.exec(line);
    if (quote) {
      const scan = fenceScan(line.slice((quote[0] as string).length), quotedState);
      const delim = !!scan.match;
      return {
        plain,
        quoted: scan.next,
        fenced: delim || scan.next.inFence,
        delim,
        opening: scan.opening,
        quotedDelim: delim,
        match: scan.match,
      };
    }
    if (quotedState.inFence) quotedState = { inFence: false, marker: "", markerLen: 0 };
  }
  const scan = fenceScan(line, plain);
  const delim = !!scan.match;
  return {
    plain: scan.next,
    quoted: quotedState,
    fenced: delim || scan.next.inFence,
    delim,
    opening: scan.opening,
    quotedDelim: false,
    match: scan.match,
  };
}

// CommonMark HTML blocks: runs of lines that render as raw HTML. A markdown
// backslash escape is meaningless inside one (rehype-raw reparses the block with
// parse5, where a "\" is literal text), so brace and angle escapes must leave these
// lines byte-identical. The scanner flags them and mapProseLinesOutsideHtml skips
// them. Detection is top-level; blockquote-nested HTML is treated as prose.
const HTML_BLOCK_TAGS =
  "address|article|aside|base|basefont|blockquote|body|caption|center|col|" +
  "colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|" +
  "form|frame|frameset|h1|h2|h3|h4|h5|h6|head|header|hr|html|iframe|legend|li|" +
  "link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|section|" +
  "summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul";

// Start conditions in CommonMark precedence order. `end: null` closes at the next
// blank line (types 6 and 7); an `end` RegExp closes on the first line it matches
// (types 1 through 5). A type-7 start (a lone complete tag) cannot interrupt a
// paragraph, so it only opens on a line preceded by a blank one.
const HTML_BLOCK_STARTS: { open: RegExp; end: RegExp | null; type7?: boolean }[] = [
  { open: /^ {0,3}<(pre|script|style|textarea)(\s|>|$)/i, end: /<\/(pre|script|style|textarea)>/i },
  { open: /^ {0,3}<!--/, end: /-->/ },
  { open: /^ {0,3}<\?/, end: /\?>/ },
  { open: /^ {0,3}<![A-Za-z]/, end: />/ },
  { open: /^ {0,3}<!\[CDATA\[/, end: /\]\]>/ },
  { open: new RegExp(`^ {0,3}</?(?:${HTML_BLOCK_TAGS})(?:\\s|/?>|$)`, "i"), end: null },
  {
    open: /^ {0,3}(?:<[A-Za-z][A-Za-z0-9-]*(?:\s[^>]*)?\/?>|<\/[A-Za-z][A-Za-z0-9-]*\s*>)\s*$/,
    end: null,
    type7: true,
  },
];

// `end: undefined` means "not currently in an HTML block".
interface HtmlBlockState {
  end: RegExp | null | undefined;
}

// Advance HTML-block state one line: report whether the line is inside a raw HTML
// block and return the next state. Only non-fenced lines open or continue a block.
function stepHtmlBlock(
  line: string,
  state: HtmlBlockState,
  fenced: boolean,
  prevBlank: boolean,
): { htmlBlock: boolean; next: HtmlBlockState } {
  if (fenced) return { htmlBlock: false, next: state };
  if (state.end !== undefined) {
    if (state.end === null) {
      // Closes at a blank line, which is itself outside the block.
      if (line.trim() === "") return { htmlBlock: false, next: { end: undefined } };
      return { htmlBlock: true, next: state };
    }
    // Closes on a matching token; that closing line is the block's last line.
    if (state.end.test(line)) return { htmlBlock: true, next: { end: undefined } };
    return { htmlBlock: true, next: state };
  }
  for (const start of HTML_BLOCK_STARTS) {
    if (start.type7 && !prevBlank) continue;
    if (!start.open.test(line)) continue;
    // Types 1 through 5 whose closing token is already on the opening line are one line.
    if (start.end?.test(line)) {
      return { htmlBlock: true, next: { end: undefined } };
    }
    return { htmlBlock: true, next: { end: start.end } };
  }
  return { htmlBlock: false, next: state };
}

// Walk lines with fence and HTML-block tracking, replacing each with fn(line, info);
// info.prose is true outside any fence, info.htmlBlock true inside a raw HTML block.
// Every prose transform routes through this to skip fences.
function mapLines(content: string, fn: (line: string, info: LineInfo) => string): string {
  const lines = content.split("\n");
  let plain: FenceState = { inFence: false, marker: "", markerLen: 0 };
  let quoted: FenceState = { inFence: false, marker: "", markerLen: 0 };
  let html: HtmlBlockState = { end: undefined };
  let prevBlank = true;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    const s = stepFence(line, plain, quoted);
    plain = s.plain;
    quoted = s.quoted;
    const h = stepHtmlBlock(line, html, s.fenced, prevBlank);
    html = h.next;
    lines[i] = fn(line, {
      index: i,
      prose: !s.fenced,
      htmlBlock: h.htmlBlock,
      delim: s.delim,
      opening: s.opening,
      quoted: s.quotedDelim,
      match: s.match,
    });
    prevBlank = line.trim() === "";
  }
  return lines.join("\n");
}

// Apply `cb` to the prose lines of `content`, leaving fence delimiters and
// fenced content (including blockquoted fences) untouched.
function mapProseLines(content: string, cb: (line: string) => string): string {
  return mapLines(content, (line, info) => (info.prose ? cb(line) : line));
}

// Like mapProseLines, but also leaves raw HTML blocks untouched. The brace and
// angle escapes use this because their inserted backslash would render literally
// inside an HTML block (parse5 does not treat "\" as an escape) and corrupt content
// like a <td>{owner}</td> table cell.
function mapProseLinesOutsideHtml(content: string, cb: (line: string) => string): string {
  return mapLines(content, (line, info) => (info.prose && !info.htmlBlock ? cb(line) : line));
}

// Lowercase and alias opening code-fence language labels for a strict highlighter.
export function normalizeFences(content: string): string {
  return mapLines(content, (line, info) => {
    if (info.delim && info.opening && !info.quoted && info.match?.info) {
      const m = info.match;
      const lower = m.info.toLowerCase();
      return `${m.indent}${m.marker}${LANG_ALIAS[lower] || lower}${m.rest}`;
    }
    return line;
  });
}

const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

// Rewrite "## Step N: Title" to "## Title [#step-n-title] [step]", keeping the classic id.
export function normalizeStepHeadings(content: string): string {
  const stepHeading = /^(#{1,6})[ \t]+Step[ \t]+\d+:(.*)$/i;
  const slugger = new GithubSlugger();
  return mapLines(content, (line, info) => {
    if (!info.prose || info.htmlBlock || !ATX_HEADING.test(line)) return line;
    const heading = fromMarkdown(line.trim()).children[0] as MdastNode | undefined;
    const id = slugger.slug(heading ? classicHeadingText(heading) : "");
    const m = stepHeading.exec(line);
    return m ? `${m[1]} ${(m[2] as string).trim()} [#${id}] [step]` : line;
  });
}

const DOCTOC_START = /^ {0,3}<!-- START doctoc\b/;
const DOCTOC_END = /^ {0,3}<!-- END doctoc\b/;
const skippable = (line: string) => {
  const t = line.trim();
  return t === "" || (t.startsWith("<!--") && t.endsWith("-->"));
};
const H1 = /^ {0,3}#[ \t]/;
const h1Text = (line: string | undefined) =>
  line !== undefined && H1.test(line)
    ? line
        .trim()
        .slice(1)
        .replace(/(?:^|[ \t])#+[ \t]*$/, "")
        .replace(/\s+/g, " ")
        .trim()
    : undefined;

// Blank each doctoc table of contents line for line, keeping an H1 the
// block holds (doctoc --title) unless the same H1 follows the block.
export function stripDoctoc(content: string): string {
  const lines = content.split("\n");
  const prose: boolean[] = [];
  mapLines(content, (line, info) => {
    prose.push(info.prose);
    return line;
  });
  const marks = (re: RegExp, i: number) => prose[i] === true && re.test(lines[i] as string);
  for (let start = 0; start < lines.length; start++) {
    if (!marks(DOCTOC_START, start)) continue;
    let end = start + 1;
    while (end < lines.length && !marks(DOCTOC_END, end)) end++;
    if (end === lines.length) break;
    let next = end + 1;
    while (next < lines.length && skippable(lines[next] as string)) next++;
    const following = h1Text(lines[next]);
    for (let i = start; i <= end; i++) {
      const title = h1Text(lines[i]);
      if (title === undefined || title === following) lines[i] = "";
    }
    start = end;
  }
  return lines.join("\n");
}

// One shields.io badge image, linked or bare, as a GitHub README writes it.
const BADGE = String.raw`(?:\[!\[[^\]]*\]\(https://img\.shields\.io/[^)\s]*\)\]\([^)\s]+\)|!\[[^\]]*\]\(https://img\.shields\.io/[^)\s]*\))`;
const BADGE_LINE = new RegExp(String.raw`^[ \t]*(?:${BADGE}[ \t]*)+$`);

// Blank each line that holds only shields.io badges, line for line.
export function stripBadgeLines(content: string): string {
  return mapLines(content, (line, info) =>
    info.prose && !info.htmlBlock && BADGE_LINE.test(line) ? "" : line,
  );
}

/** One `<include>path</include>` line found by `findIncludeDirectives`. */
export interface IncludeDirective {
  /** 0-based line index. */
  index: number;
  /** Leading whitespace, so an include inside a list item stays in the item. */
  indent: string;
  target: string;
}

const INCLUDE_DIRECTIVE = /^([ \t]*)<include>([^<>]*)<\/include>[ \t]*$/;

// The include lines the docs sync expands: a whole line holding exactly
// `<include>path</include>`, outside fenced code and HTML comments, at or after
// line `from`. Anything else shaped like an include is left for scanHtmlContent.
export function findIncludeDirectives(content: string, from = 0): IncludeDirective[] {
  const found: IncludeDirective[] = [];
  mapLines(stripHtmlComments(content).content, (line, info) => {
    if (info.prose && info.index >= from) {
      const m = INCLUDE_DIRECTIVE.exec(line);
      if (m)
        found.push({ index: info.index, indent: m[1] as string, target: (m[2] as string).trim() });
    }
    return line;
  });
  return found;
}

// Strip HTML comments outside fenced and inline code, preserving line count.
// Returns { content, unclosedCommentLine }: the 1-based line of an unclosed
// comment (else null) so the caller can fail the sync and name the file.
export function stripHtmlComments(content: string): {
  content: string;
  unclosedCommentLine: number | null;
} {
  const lines = content.split("\n");
  let plain: FenceState = { inFence: false, marker: "", markerLen: 0 };
  let quoted: FenceState = { inFence: false, marker: "", markerLen: 0 };
  let inComment = false;
  let commentOpenLine = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    // Inside a multi-line comment the body is opaque: do not advance fence state.
    if (!inComment) {
      const s = stepFence(line, plain, quoted);
      plain = s.plain;
      quoted = s.quoted;
      if (s.fenced) continue;
    }
    let result = "";
    let pos = 0;
    while (pos < line.length) {
      if (inComment) {
        const end = line.indexOf("-->", pos);
        if (end === -1) {
          pos = line.length;
        } else {
          pos = end + 3;
          inComment = false;
        }
        continue;
      }
      // Outside a comment an inline code span is opaque: "<!--" inside backticks
      // is not an opener. Handle whichever comes first, the span or the opener.
      const tick = line.indexOf("`", pos);
      const start = line.indexOf("<!--", pos);
      if (start === -1 && tick === -1) {
        result += line.slice(pos);
        pos = line.length;
      } else if (tick !== -1 && (start === -1 || tick < start)) {
        result += line.slice(pos, tick);
        const spanLen = inlineCodeSpanLen(line, tick);
        result += line.slice(tick, tick + spanLen);
        pos = tick + spanLen;
      } else {
        result += line.slice(pos, start);
        pos = start + 4;
        inComment = true;
        commentOpenLine = i + 1;
      }
    }
    if (result !== line) lines[i] = result.trimEnd();
  }
  return {
    content: lines.join("\n"),
    unclosedCommentLine: inComment ? commentOpenLine : null,
  };
}

// Length of the inline-code run at line[start]: the whole span when closed by a
// later run of the same length, else just the opening run. Per-line (CommonMark).
function inlineCodeSpanLen(line: string, start: number): number {
  let n = 0;
  while (line[start + n] === "`") n++;
  let k = start + n;
  while (k < line.length) {
    const idx = line.indexOf("`".repeat(n), k);
    if (idx === -1) break;
    let m = 0;
    while (line[idx + m] === "`") m++;
    if (m === n) return idx + n - start;
    k = idx + m;
  }
  return n;
}

// Apply fn to the parts of line outside inline code spans, leaving spans byte-identical.
function mapOutsideInlineCode(line: string, fn: (seg: string) => string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      let j = line.indexOf("`", i);
      if (j === -1) j = line.length;
      out += fn(line.slice(i, j));
      i = j;
      continue;
    }
    const spanLen = inlineCodeSpanLen(line, i);
    out += line.slice(i, i + spanLen);
    i += spanLen;
  }
  return out;
}

// Autolinks (<https://x>, <user@host>). The lookbehind skips a CommonMark link
// destination [text](<url>) / ![alt](<url>) so its angle brackets stay intact.
const URL_AUTOLINK = /(?<!\]\(\s*)<(https?:\/\/[^\s<>]+)>/g;
const EMAIL_AUTOLINK = /(?<!\]\(\s*)<([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>/g;

// .mdx-forward escape, no-op in the current .md pipeline: rewrite autolinks and
// escape a stray "<", leaving "<" before a letter or "/" so real tags stay tags.
// Skips raw HTML blocks, where an escaped "<" would render as a literal backslash.
export function normalizeAngleBrackets(content: string): string {
  return mapProseLinesOutsideHtml(content, (line) =>
    mapOutsideInlineCode(line, (seg) =>
      seg
        .replace(URL_AUTOLINK, "[$1]($1)")
        .replace(EMAIL_AUTOLINK, "[$1](mailto:$1)")
        .replace(/(^|[^\\])<(?![A-Za-z/])/g, "$1\\<"),
    ),
  );
}

// .mdx-forward escape, no-op in the current .md pipeline: escape literal braces in
// prose. Skips raw HTML blocks, where an escaped brace would render as a literal
// backslash instead of disappearing.
export function escapeCurlyBraces(content: string): string {
  return mapProseLinesOutsideHtml(content, (line) =>
    mapOutsideInlineCode(line, (seg) => seg.replace(/(?<!\\)([{}])/g, "\\$1")),
  );
}

// .mdx-forward normalization, no-op in the current .md pipeline: self-close void
// elements so a future .mdx flip does not error on a bare "<br>".
const VOID_ELEMENTS = "area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr";
const VOID_OPENER = new RegExp(`<(${VOID_ELEMENTS})\\b`, "gi");

// Self-close each void tag in `seg`. The tag's end comes from `tagTerminator`,
// the tokenizer every scanner shares, so a long run of spaces or quotes inside
// a tag costs one pass; a tag the segment never terminates ends the scan.
function selfCloseVoidTags(seg: string): string {
  if (!seg.includes(">")) return seg;
  let out = "";
  let last = 0;
  VOID_OPENER.lastIndex = 0;
  for (let m = VOID_OPENER.exec(seg); m !== null; m = VOID_OPENER.exec(seg)) {
    const nameEnd = m.index + m[0].length;
    const t = tagTerminator(seg, nameEnd, null, false);
    if (t.end === null) break;
    const attrs = seg.slice(nameEnd, t.end).trimEnd();
    if (!attrs.endsWith("/")) {
      out += `${seg.slice(last, nameEnd)}${attrs} />`;
      last = t.end + 1;
    }
    VOID_OPENER.lastIndex = t.end + 1;
  }
  return out + seg.slice(last);
}

export function selfCloseVoidElements(content: string): string {
  return mapProseLines(content, (line) => mapOutsideInlineCode(line, selfCloseVoidTags));
}

// Raw-text elements: parse5 (via rehype-raw) treats their content as opaque
// text until the matching close tag, so an unclosed one swallows every block
// after it and the sanitizer then strips the lot, silently reducing the page
// to whatever preceded the opener. parse5 also ignores the self-closing slash
// on them, so `<iframe src=... />` swallows content the same way. The element
// vocabulary (`RAW_TEXT_ELEMENTS`, `PLAINTEXT_ELEMENT`) and the quote-aware
// tag terminator are imported from mdx-plugins/html-delimiters.ts, the one
// home of the tokenizer, so this line-oriented scan and the
// per-node `<div>` scanner the plugins use can never disagree on what is
// raw text or where a tag ends. What stays here is the driver they do not
// share: walking Markdown source line by line, masking fences and inline
// code, carrying a tag that spans lines as `PendingTag` state, stripping
// `<include>`, and measuring nesting depth.

// Void elements never take a close tag, so they are depth-neutral in the
// nesting scan below.
const VOID_SET = new Set(VOID_ELEMENTS.split("|"));

// A tag opener: `<` or `</` and a name, with no regard for what follows. The
// lookahead rejects autolink-shaped text (`<https://x>`). The tag's end is found
// by `tagTerminator`, so an opener the line never completes carries pending
// state into the next lines instead of passing the scan: CommonMark HTML-block
// openers, inline raw HTML, and MDX JSX tags may all legally span lines.
const TAG_OPENER = /<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>]|$)/g;

// A tag opener whose ">" has not been seen yet: the scan is inside the tag,
// consuming attribute text (possibly across lines) until an unquoted ">".
interface PendingTag {
  tag: string;
  isClose: boolean;
  /** 1-based line of the opener, for issue attribution. */
  line: number;
  /** Attribute text accumulated so far, to detect a self-closing "/". */
  attrs: string;
  /** Open quote character when the line ended inside a quoted value. */
  quote: string | null;
  /** True when the line ended in attribute-value position (just after "="). */
  expectValue: boolean;
}

/** Result of `scanHtmlContent`: structural defects in a page's raw HTML. */
export interface HtmlScanResult {
  /** The input with every `<include>` element removed, line count preserved. */
  content: string;
  /**
   * First raw-text element opened but never closed (1-based line), else null.
   * At most one per file by construction: the first unclosed opener consumes
   * everything to EOF, so any later defect is inside its opaque body.
   */
  unclosedRawText: { tag: string; line: number } | null;
  /**
   * Tag whose "<" was seen but whose closing ">" never arrived by EOF, for a
   * non-raw-text tag name (raw-text ones report as `unclosedRawText`). parse5's
   * tokenizer stays inside the tag to end of input — `<div a="` swallows the
   * rest of the page exactly like an unclosed `<script>` does. Null when none;
   * at most one per file, since the tag consumes everything to EOF.
   */
  unterminatedTag: { tag: string; line: number } | null;
  /** 1-based lines of `<include>` open tags (all removed from `content`). */
  includeLines: number[];
  /** Deepest HTML element nesting reached outside code. */
  maxNestingDepth: number;
  /** 1-based line where `maxNestingDepth` was first reached (0 at depth 0). */
  maxNestingLine: number;
}

// Length of the backtick run starting at `start`.
function backtickRunLength(line: string, start: number): number {
  let n = 0;
  while (line[start + n] === "`") n++;
  return n;
}

// Index of the first backtick run of exactly `length` characters at or after
// `from`, or -1.
function findBacktickRun(line: string, from: number, length: number): number {
  let k = from;
  for (;;) {
    const idx = line.indexOf("`", k);
    if (idx === -1) return -1;
    const m = backtickRunLength(line, idx);
    if (m === length) return idx;
    k = idx + m;
  }
}

// A line that ends a paragraph for span pairing: blank, or a fence delimiter.
const PARAGRAPH_BREAK = /^\s*(?:```|~~~)/;

// A line whose inline content cannot run on to the next line: a heading or a table row.
const ENDS_OWN_INLINE = /^\s*#|\|/;
// A line that may start a new block (blockquote, list item, heading, HTML block,
// setext underline, thematic break, table row) and so end the paragraph above it.
const MAY_START_BLOCK = /^\s*(?:[>#<|=_~*+-]|\d{1,9}[.)](?:\s|$))|\|/;

// True when a span opened on line `from` and closed on line `to` is certainly one
// paragraph: every line after the first is a plain continuation line.
function sameParagraph(lines: string[], from: number, to: number): boolean {
  if (ENDS_OWN_INLINE.test(lines[from] as string)) return false;
  for (let k = from + 1; k <= to; k++) {
    if (MAY_START_BLOCK.test(lines[k] as string)) return false;
  }
  return true;
}

// True when the backtick at `at` follows an odd run of backslashes at or after `from`.
function isEscaped(line: string, at: number, from: number): boolean {
  let k = at;
  while (k > from && line[k - 1] === "\\") k--;
  return (at - k) % 2 === 1;
}

// Where an inline code span left open at the end of a line closes. CommonMark
// pairs a backtick run with the next run of the same length anywhere in the
// paragraph, so the per-line pairing of `inlineCodeSpanLen` is only exact for a
// run that has a partner on its own line. The index maps each run length to
// the lines of the paragraph holding such a run, built once per paragraph.
class SpanCloserIndex {
  private builtFrom = 0;
  private end = -1;
  private byLength = new Map<number, number[]>();

  constructor(private readonly lines: string[]) {}

  /** The first line after `from`, in its paragraph, with a run of exactly `length`; -1 if none. */
  closerLine(from: number, length: number): number {
    if (from < this.builtFrom || from >= this.end) this.build(from);
    const found = this.byLength.get(length);
    if (!found) return -1;
    let lo = 0;
    let hi = found.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((found[mid] as number) > from) hi = mid;
      else lo = mid + 1;
    }
    return lo < found.length ? (found[lo] as number) : -1;
  }

  private build(from: number): void {
    this.builtFrom = from;
    this.byLength = new Map();
    let j = from + 1;
    for (; j < this.lines.length; j++) {
      const line = this.lines[j] as string;
      if (line.trim() === "" || PARAGRAPH_BREAK.test(line)) break;
      for (let k = line.indexOf("`"); k !== -1;) {
        const m = backtickRunLength(line, k);
        const at = this.byLength.get(m);
        if (!at) this.byLength.set(m, [j]);
        else if (at[at.length - 1] !== j) at.push(j);
        k = line.indexOf("`", k + m);
      }
    }
    this.end = j;
  }
}

const closeTagPatterns = new Map<string, RegExp>();

// Index just past the `</tag ...>` close tag in `line` at or after `pos`, or
// null when the tag is not closed on this line. Case-insensitive; the name
// must be followed by ">", "/", or whitespace so `</scriptx>` does not close.
function closeTagEnd(line: string, tag: string, pos: number): number | null {
  let pattern = closeTagPatterns.get(tag);
  if (!pattern) {
    pattern = new RegExp(`</${tag}(?=[>/\\s])`, "gi");
    closeTagPatterns.set(tag, pattern);
  }
  pattern.lastIndex = pos;
  const at = pattern.exec(line);
  if (!at) return null;
  // No ">" after the first candidate means none after any later one either.
  const gt = line.indexOf(">", at.index + at[0].length);
  return gt === -1 ? null : gt + 1;
}

// Structural scan of a page's raw HTML, outside fenced and inline code, for the
// sync-time validation in @coder/docs-build. Line-count preserving, so reported
// lines refer to the file the author edits (run it on comment-stripped content):
//
// - Raw-text elements (script, style, iframe, ...) opened but never closed are
//   reported: with allowDangerousHtml + rehype-raw one such opener swallows the
//   rest of the page (see RAW_TEXT_ELEMENTS in mdx-plugins/html-delimiters.ts;
//   `<plaintext>` is raw text to EOF with no end tag, so it is always one).
// - `<include>` elements are removed from the content and their lines reported:
//   fumadocs-mdx's remarkInclude resolves them as build-machine file reads, an
//   arbitrary-file-read primitive the day the pipeline emits .mdx.
// - Element nesting depth is measured (a simple tag-depth count) so the caller
//   can cap it before pathological nesting reaches the recursive sanitizer walk.
export function scanHtmlContent(content: string): HtmlScanResult {
  const lines = content.split("\n");
  let plain: FenceState = { inFence: false, marker: "", markerLen: 0 };
  let quoted: FenceState = { inFence: false, marker: "", markerLen: 0 };
  // Inside a raw-text element or an <include> the body is opaque: no markdown,
  // no nested tags, only the matching close tag ends it.
  let rawTag: string | null = null;
  let rawOpenLine = -1;
  let inInclude = false;
  let pending: PendingTag | null = null;
  // Length of a backtick run left open at the end of a line that a later line of
  // the paragraph closes: the lines up to that closer are scanned as markup.
  let forceRun: number | null = null;
  // Set when a cross-line pairing may cross a block boundary: no span is
  // trusted for the rest of the paragraph.
  let noSpans = false;
  const spanCloser = new SpanCloserIndex(lines);
  const includeLines: number[] = [];
  let depth = 0;
  let maxNestingDepth = 0;
  let maxNestingLine = 0;
  // Opaque regions (a raw-text body, a pending tag's attribute text) must not
  // blind the <include> scan: an unclosed <script> earlier in the file would
  // otherwise let an <include> reach the written output in lenient mode, and
  // the removal is meant to be unconditional. Strips any include opener from
  // the consumed text and records its line.
  const stripIncludes = (text: string, line1: number): string => {
    if (!/<include(?=[\s/>]|$)/i.test(text)) return text;
    includeLines.push(line1);
    return text.replace(/<include\b[^>]*>?/gi, "");
  };
  const reachDepth = (d: number, line1: number): void => {
    if (d > maxNestingDepth) {
      maxNestingDepth = d;
      maxNestingLine = line1;
    }
  };
  // Upper bound on the depth if a code span hid the opener of the current
  // opaque region (a tag's attributes, a raw-text body), making the region
  // markup: each opening tag in it counts and no closing tag does. Null when
  // the opener was certainly not in a span.
  let shadow: number | null = null;
  const shadowOpeners = new RegExp(TAG_OPENER.source, "g");
  const countShadow = (text: string, line1: number): void => {
    if (shadow === null) return;
    shadowOpeners.lastIndex = 0;
    for (let m = shadowOpeners.exec(text); m !== null; m = shadowOpeners.exec(text)) {
      if (m[1] === "/" || VOID_SET.has((m[2] as string).toLowerCase())) continue;
      shadow++;
      reachDepth(shadow, line1);
    }
  };
  const endShadow = (): void => {
    if (shadow !== null) depth = Math.max(depth, shadow);
    shadow = null;
  };
  // Apply one completed tag's structural effect: include capture, raw-text
  // open, nesting depth. `line1` is the 1-based line of the tag's "<" for
  // issue attribution (a multi-line tag is attributed to its opener line).
  const applyTag = (tag: string, isClose: boolean, selfClosed: boolean, line1: number): void => {
    if (tag === "include") {
      // The element is dropped from the content by the caller; a stray close
      // tag is dropped too and is otherwise inert.
      if (!isClose && !selfClosed) inInclude = true;
      return;
    }
    if (isRawTextElement(tag)) {
      // A close tag outside any raw-text body is inert.
      if (!isClose) {
        rawTag = tag;
        rawOpenLine = line1;
      }
      return;
    }
    if (VOID_SET.has(tag)) return;
    if (isClose) {
      depth = Math.max(0, depth - 1);
      return;
    }
    if (selfClosed) return;
    depth++;
    reachDepth(depth, line1);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (rawTag === null && !inInclude && pending === null) {
      const s = stepFence(line, plain, quoted);
      plain = s.plain;
      quoted = s.quoted;
      if (s.fenced) {
        forceRun = null;
        noSpans = false;
        continue;
      }
    }
    let result = "";
    let pos = 0;
    // Backticks before `suppressUntil` are not span delimiters (see forceRun).
    let suppressUntil = 0;
    if (line.trim() === "") {
      forceRun = null;
      noSpans = false;
    } else if (forceRun !== null) {
      const closer = findBacktickRun(line, 0, forceRun);
      suppressUntil = closer === -1 ? line.length : closer + forceRun;
      if (closer !== -1) forceRun = null;
    }
    // The next backtick and the next tag opener at or after the scan position,
    // found once and reused, so a line with many of one kind and none of the
    // other is not rescanned from every position.
    let tickAt = -2;
    const findTick = (from: number): number => {
      if (tickAt === -1 || tickAt >= from) return tickAt;
      tickAt = line.indexOf("`", from);
      return tickAt;
    };
    let openerAt: RegExpExecArray | null | undefined;
    const findOpener = (from: number): RegExpExecArray | null => {
      if (openerAt === null || (openerAt !== undefined && openerAt.index >= from))
        return openerAt ?? null;
      TAG_OPENER.lastIndex = from;
      openerAt = TAG_OPENER.exec(line);
      return openerAt;
    };
    while (pos < line.length) {
      if (pending !== null) {
        // Inside a tag that opened on an earlier line: consume attribute text
        // until the unquoted ">" that ends it. An <include>'s innards are
        // dropped; any other tag's are preserved verbatim.
        const t = tagTerminator(line, pos, pending.quote, pending.expectValue);
        if (t.end === null) {
          // The attribute text is opaque, but not to the include scan: a
          // quoted value left open swallows an <include> on a later line.
          if (pending.tag !== "include") result += stripIncludes(line.slice(pos), i + 1);
          countShadow(line.slice(pos), i + 1);
          pending.attrs += line.slice(pos);
          pending.quote = t.quote;
          pending.expectValue = t.expectValue;
          pos = line.length;
          continue;
        }
        const attrs = pending.attrs + line.slice(pos, t.end);
        if (pending.tag !== "include") result += line.slice(pos, t.end + 1);
        countShadow(line.slice(pos, t.end), i + 1);
        applyTag(pending.tag, pending.isClose, attrs.trim().endsWith("/"), pending.line);
        if (rawTag === null) endShadow();
        pending = null;
        pos = t.end + 1;
        continue;
      }
      if (rawTag !== null) {
        // `<plaintext>` has no end tag: raw text to EOF, so it never closes.
        const end = rawTag === PLAINTEXT_ELEMENT ? null : closeTagEnd(line, rawTag, pos);
        const consumed = end === null ? line.slice(pos) : line.slice(pos, end);
        // The raw-text body is opaque to markdown, but not to the include scan
        // (see stripIncludes above).
        result += stripIncludes(consumed, i + 1);
        countShadow(consumed, i + 1);
        pos = end === null ? line.length : end;
        if (end !== null) {
          rawTag = null;
          endShadow();
        }
        continue;
      }
      if (inInclude) {
        // The include body (a file path) is dropped along with the element.
        const end = closeTagEnd(line, "include", pos);
        pos = end === null ? line.length : end;
        if (end !== null) inInclude = false;
        continue;
      }
      // An inline code span is opaque: a tag inside backticks is not HTML.
      // Handle whichever comes first, the span or the next tag opener. An
      // opener starts a tag even when the line never completes it: the tag may
      // span lines, or malformed quoting may hide its ">" until later.
      const tick = noSpans ? -1 : findTick(Math.max(pos, suppressUntil));
      const opener = findOpener(pos);
      if (opener === null && tick === -1) {
        result += line.slice(pos);
        pos = line.length;
        continue;
      }
      if (tick !== -1 && (opener === null || tick < opener.index)) {
        if (isEscaped(line, tick, pos)) {
          // A literal backtick; the rest of its run may still open a span.
          result += line.slice(pos, tick + 1);
          pos = tick + 1;
          continue;
        }
        result += line.slice(pos, tick);
        const spanLen = inlineCodeSpanLen(line, tick);
        result += line.slice(tick, tick + spanLen);
        pos = tick + spanLen;
        // A run with no partner on its line may pair with one on a later line
        // of the same paragraph, which the parser then reads as code from the
        // run to the partner. Scan that stretch as markup rather than trust a
        // pairing the parser may not make.
        if (spanLen === backtickRunLength(line, tick) && forceRun === null) {
          const closer = spanCloser.closerLine(i, spanLen);
          if (closer !== -1) {
            if (sameParagraph(lines, i, closer)) forceRun = spanLen;
            else noSpans = true;
          }
        }
        continue;
      }
      const match = opener as RegExpExecArray;
      const isClose = match[1] === "/";
      const tag = (match[2] as string).toLowerCase();
      const nameEnd = match.index + match[0].length;
      if (tag === "include") {
        if (!isClose) includeLines.push(i + 1);
        result += line.slice(pos, match.index);
      }
      const t = tagTerminator(line, nameEnd, null, false);
      if (noSpans || forceRun !== null || match.index < suppressUntil) shadow = depth;
      if (t.end === null) {
        // The tail is opaque attribute text consuming to end of line (and
        // possibly to EOF): keep the include scan alive in it too.
        if (tag !== "include") result += stripIncludes(line.slice(pos), i + 1);
        countShadow(line.slice(nameEnd), i + 1);
        pending = {
          tag,
          isClose,
          line: i + 1,
          attrs: line.slice(nameEnd),
          quote: t.quote,
          expectValue: t.expectValue,
        };
        pos = line.length;
      } else {
        if (tag !== "include") result += line.slice(pos, t.end + 1);
        countShadow(line.slice(nameEnd, t.end), i + 1);
        applyTag(tag, isClose, line.slice(nameEnd, t.end).trim().endsWith("/"), i + 1);
        if (rawTag === null) endShadow();
        pos = t.end + 1;
      }
    }
    if (result !== line) lines[i] = result.trimEnd();
  }
  // A tag still inside its "<...>" at EOF (its ">" never arrived) swallows the
  // rest of the page: a raw-text opener still opened a CommonMark type-1 HTML
  // block, and any other tag keeps parse5's tokenizer in tag state to end of
  // input. Report the raw-text case as unclosed raw text and the rest — close
  // tags included — under their own group.
  let unterminatedTag: { tag: string; line: number } | null = null;
  if (pending !== null) {
    if (!pending.isClose && isRawTextElement(pending.tag)) {
      rawTag = pending.tag;
      rawOpenLine = pending.line;
    } else {
      unterminatedTag = { tag: pending.tag, line: pending.line };
    }
  }
  return {
    content: lines.join("\n"),
    unclosedRawText: rawTag === null ? null : { tag: rawTag, line: rawOpenLine },
    unterminatedTag,
    includeLines,
    maxNestingDepth,
    maxNestingLine,
  };
}

/** Result of `scanMarkdownNesting`. */
export interface MarkdownNesting {
  /** Deepest blockquote and list nesting reached on any line outside code. */
  maxDepth: number;
  /** 1-based line where `maxDepth` was first reached (0 at depth 0). */
  line: number;
}

const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST_MARKER = /(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/y;

// The blockquote and list nesting one line opens: each `>` and each list
// marker in its container prefix is one level, and a list item indented k
// columns sits at most k/2 levels in, since a nested item must start at its
// parent's content offset (two columns at least).
function containerDepth(line: string): number {
  if (THEMATIC_BREAK.test(line)) return 0;
  let i = 0;
  let indent = 0;
  while (line[i] === " " || line[i] === "\t") {
    indent += line[i] === "\t" ? 4 : 1;
    i++;
  }
  let depth = 0;
  let lists = 0;
  while (i < line.length) {
    if (line[i] === ">") {
      depth++;
      i++;
    } else {
      LIST_MARKER.lastIndex = i;
      const marker = LIST_MARKER.exec(line);
      if (!marker) break;
      depth++;
      lists++;
      i += marker[0].length;
    }
    while (line[i] === " " || line[i] === "\t") i++;
  }
  return lists > 0 ? depth + Math.floor(indent / 2) : depth;
}

/**
 * Maximum blockquote and list nesting depth allowed in one page. The real
 * corpus nests a few levels; the Markdown parser takes minutes on a thousand
 * and the compile overflows the stack, so deeper nesting fails before
 * anything parses the page.
 */
export const MAX_MARKDOWN_NESTING_DEPTH = 100;

// Measure blockquote and list nesting line by line, outside fenced code and
// raw HTML blocks, without parsing. A deeply nested container recurses in
// every later stage (the Markdown parser takes minutes on it, then the
// compile overflows the stack), so the sync caps it before anything parses.
export function scanMarkdownNesting(content: string): MarkdownNesting {
  let maxDepth = 0;
  let line = 0;
  mapLines(content, (text, info) => {
    if (info.prose && !info.htmlBlock) {
      const depth = containerDepth(text);
      if (depth > maxDepth) {
        maxDepth = depth;
        line = info.index + 1;
      }
    }
    return text;
  });
  return { maxDepth, line };
}

// Thrown by parseFrontmatter for an invalid leading YAML block, so callers can
// attribute the failure to the source file instead of a raw YAMLException.
export class FrontmatterError extends Error {
  reason: string;
  constructor(reason: string) {
    super(`invalid YAML frontmatter: ${reason}`);
    this.name = "FrontmatterError";
    this.reason = reason;
  }
}

interface ManifestMeta {
  title?: string;
  description?: string;
}

const pick = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : null);

// Parse a leading YAML frontmatter block (mapping bodies only, so a "---" thematic
// break stays content). Returns { title, description, endLine }: string values or
// null, and endLine, the first body line (0 when there is no frontmatter).
export function parseFrontmatter(content: string): {
  title: string | null;
  description: string | null;
  premiumCallout: string | null;
  /**
   * The raw `premium_callout` frontmatter value, untouched by `pick`'s
   * string/non-empty narrowing: present (as whatever type YAML gave it —
   * a number, a list, an empty or whitespace-only string, anything) exactly
   * when the frontmatter has a `premium_callout` key at all, absent (the key
   * is omitted from this return value) otherwise. `premiumCallout` above
   * collapses "absent" and "present but not a usable string" into the same
   * `null`, which is right for a caller that only wants the good value; a
   * caller that must tell those apart to report a malformed value (the sync)
   * needs this instead.
   */
  premiumCalloutRaw?: unknown;
  /**
   * The raw `toc_depth` frontmatter value, on the same terms as
   * `premiumCalloutRaw`: present exactly when the key is, as whatever YAML
   * parsed. The sync validates it (an integer from 2 to 6) and reports
   * anything else against the file.
   */
  tocDepthRaw?: unknown;
  /** The raw `_openapi` frontmatter value, on the same terms; the sync validates it. */
  openapiRaw?: unknown;
  endLine: number;
} {
  const none = { title: null, description: null, premiumCallout: null, endLine: 0 };
  let matter: string | undefined;
  let data: unknown;
  try {
    ({ matter, data } = parseYamlFrontmatter(content));
  } catch (err) {
    const e = err as { reason?: string; message?: string };
    throw new FrontmatterError(e.reason ?? e.message ?? String(err));
  }
  if (!matter || data === null || typeof data !== "object" || Array.isArray(data)) {
    return none;
  }
  const obj = data as Record<string, unknown>;
  // The parser accepts a closing delimiter with trailing text on the same line
  // ("---# Heading"), but endLine counts whole lines, so that text would be
  // silently deleted from the body. Reject such a close: the block stays content.
  if (!matter.endsWith("\n")) {
    const rest = content.slice(matter.length);
    const nl = rest.indexOf("\n");
    const trailing = nl === -1 ? rest : rest.slice(0, nl);
    if (trailing.trim() !== "") return none;
  }
  // matter spans both "---" delimiters plus a trailing newline (when there is a
  // body); subtract that newline so the empty split tail is not a body line.
  const lineCount = matter.split("\n").length;
  const endLine = matter.endsWith("\n") ? lineCount - 1 : lineCount;
  return {
    title: pick(obj.title),
    description: pick(obj.description),
    premiumCallout: pick(obj.premium_callout),
    endLine,
    ...(obj.premium_callout !== undefined ? { premiumCalloutRaw: obj.premium_callout } : {}),
    ...(obj.toc_depth !== undefined ? { tocDepthRaw: obj.toc_depth } : {}),
    ...(obj._openapi !== undefined ? { openapiRaw: obj._openapi } : {}),
  };
}

// Resolve the page title by precedence (frontmatter, first body H1, manifest,
// route) and locate the lines to strip. Coordinates are original-line, h1Line -1
// when absent.
export function extractTitle(
  content: string,
  route: string,
  manifestMeta: Map<string, ManifestMeta> = new Map(),
): {
  title: string;
  h1Line: number;
  frontmatterEnd: number;
  description: string | null;
  premiumCallout: string | null;
  /** See `parseFrontmatter`'s `premiumCalloutRaw`; threaded through unchanged. */
  premiumCalloutRaw?: unknown;
  /** See `parseFrontmatter`'s `tocDepthRaw`; threaded through unchanged. */
  tocDepthRaw?: unknown;
  /** See `parseFrontmatter`'s `openapiRaw`; threaded through unchanged. */
  openapiRaw?: unknown;
} {
  const fm = parseFrontmatter(content);
  const body = fm.endLine > 0 ? content.split("\n").slice(fm.endLine).join("\n") : content;
  let h1Title: string | null = null;
  let h1BodyLine = -1;
  // Comments are opaque to title extraction. stripHtmlComments preserves the
  // line count, so info.index stays an original-body line, and it also catches
  // a "<!--" opened mid-line, which no HTML-block start condition matches. The
  // !info.htmlBlock guard still skips genuine (non-comment) raw HTML blocks.
  mapLines(stripHtmlComments(body).content, (line, info) => {
    if (h1Title === null && info.prose && !info.htmlBlock) {
      // [^\n] rather than ".": a U+2028/U+2029 in the heading is line content
      // here (the file is only split on "\n"), but "." excludes both, which
      // would silently defeat extraction and leave the H1 unstripped.
      const m = /^#\s+([^\n]+?)\s*#*\s*$/.exec(line);
      if (m) {
        h1Title = (m[1] as string).replace(/`/g, "").trim();
        h1BodyLine = info.index;
      }
    }
    return line;
  });
  const h1Line = h1BodyLine === -1 ? -1 : fm.endLine + h1BodyLine;
  const meta = manifestMeta.get(route);
  const title = fm.title ?? h1Title ?? meta?.title ?? titleCase(lastSeg(route) || "Docs");
  return {
    title,
    h1Line,
    frontmatterEnd: fm.endLine,
    description: fm.description,
    premiumCallout: fm.premiumCallout,
    ...(fm.premiumCalloutRaw !== undefined ? { premiumCalloutRaw: fm.premiumCalloutRaw } : {}),
    ...(fm.tocDepthRaw !== undefined ? { tocDepthRaw: fm.tocDepthRaw } : {}),
    ...(fm.openapiRaw !== undefined ? { openapiRaw: fm.openapiRaw } : {}),
  };
}

/**
 * The id each heading of a page body renders with, from the passes the sync
 * and the MDX pipeline run: `normalizeStepHeadings`, `remarkClassicHeadingIds`
 * and `safeHeadingId`. `line` is the heading's 0-based line in `body`.
 */
export function headingIds(body: string): { line: number; depth: number; id: string }[] {
  const content = stripHtmlComments(normalizeStepHeadings(body)).content;
  const nesting = scanMarkdownNesting(content);
  if (nesting.maxDepth > MAX_MARKDOWN_NESTING_DEPTH) {
    throw new Error(
      `blockquotes or lists nested ${nesting.maxDepth} levels at line ${nesting.line}, past the ${MAX_MARKDOWN_NESTING_DEPTH} allowed`,
    );
  }
  const tree = fromMarkdown(content) as MdastNode;
  remarkClassicHeadingIds()(tree);
  const headings: { line: number; depth: number; id: string }[] = [];
  visitHeadings(tree, (heading) => {
    const id = classicHeadingId(heading);
    const line = heading.position?.start?.line;
    if (id !== undefined && line !== undefined && heading.depth !== undefined) {
      headings.push({ line: line - 1, depth: heading.depth, id: safeHeadingId(id) });
    }
  });
  return headings;
}

// Context supplied to rewriteTarget/rewriteContent: image handling and the
// resolvers that turn a docs-relative link into an output href.
export interface RewriteContext {
  imageRemote?: string;
  resolveMd: (rel: string) => string | null;
  copyImage: (rel: string) => string | null;
  sourceLink?: (repoRel: string) => string | null;
  /** Absolute URLs the source publishes its own pages under, mapped back to a route. */
  selfUrlPrefixes?: readonly string[];
  /** Href for a route found under `selfUrlPrefixes`, or null when no page has it. */
  resolveRoute?: (route: string, url: string) => string | null;
}

// The route a URL names under the longest matching prefix, or null when it is
// under none. A prefix matches whole path segments only.
function selfUrlRoute(
  url: string,
  prefixes: readonly string[],
): { route: string; anchor: string } | null {
  let best: string | null = null;
  for (const raw of prefixes) {
    const prefix = trimTrailingSlashes(raw);
    if (!url.startsWith(prefix) || !/^(?:[/?#]|$)/.test(url.slice(prefix.length))) continue;
    if (best === null || prefix.length > best.length) best = prefix;
  }
  if (best === null) return null;
  const rest = url.slice(best.length);
  const hash = rest.indexOf("#");
  const anchor = hash === -1 ? "" : rest.slice(hash);
  const pathPart = (hash === -1 ? rest : rest.slice(0, hash)).split("?")[0] as string;
  return { route: trimSlashes(pathPart), anchor };
}

// Rewrite one link/image target relative to currentRel (a docs/-relative path),
// or return null to leave it unchanged. ctx supplies imageRemote/resolveMd/
// copyImage/sourceLink, and selfUrlPrefixes/resolveRoute for the source's own URLs.
export function rewriteTarget(
  target: string,
  currentRel: string,
  ctx: RewriteContext,
): string | null {
  if (ctx.selfUrlPrefixes && ctx.resolveRoute) {
    const self = selfUrlRoute(target, ctx.selfUrlPrefixes);
    if (self) {
      const href = ctx.resolveRoute(self.route, target);
      return href === null ? null : `${href}${self.anchor}`;
    }
  }
  if (/^(https?:|mailto:|tel:|#|\/\/)/i.test(target)) return null;
  const [pathWithQuery, anchor] = target.split("#");
  // A query string on a relative target is dropped, whatever the target: a
  // page, an image, or a video. It means nothing on a file in the corpus and
  // is a GitHub habit (`open-in-coder.mp4?raw=true` renders the file instead
  // of its blob page there); left in place, a video keeps a relative,
  // query-suffixed src that resolves to nothing. This also applies with
  // `imageRemote` set, where a query could otherwise reach the remote as a
  // transform parameter; the corpus writes none, and a remote transform would
  // be a per-image contract to design, not something to forward by accident.
  // Only the query before the `#` is dropped: text after the anchor belongs
  // to the fragment and is passed through untouched.
  const rawPath = pathWithQuery?.split("?")[0];
  if (!rawPath) return null;
  const withAnchor = (href: string) => (anchor ? `${href}#${anchor}` : href);

  let resolvedRel: string;
  if (rawPath.startsWith("/")) {
    resolvedRel = posix.normalize(rawPath.replace(/^\/+/, ""));
  } else {
    resolvedRel = posix.normalize(posix.join(posix.dirname(currentRel), rawPath));
  }

  const lower = resolvedRel.toLowerCase();
  const ext = lower.slice(lower.lastIndexOf("."));

  // Target escapes docs/ (e.g. ../../coderd): it cannot resolve offline, so point
  // non-image targets at GitHub; escaping images are left alone (they need bundling).
  if (resolvedRel.startsWith("..")) {
    if (IMAGE_EXT.has(ext) || !ctx.sourceLink) return null;
    const repoRel = posix.normalize(posix.join("docs", posix.dirname(currentRel), rawPath));
    if (repoRel.startsWith("..")) return null;
    const href = ctx.sourceLink(repoRel);
    return href ? withAnchor(href) : null;
  }

  if (IMAGE_EXT.has(ext)) {
    if (ctx.imageRemote) return `${ctx.imageRemote}/${resolvedRel}`;
    return ctx.copyImage(resolvedRel);
  }
  if (lower.endsWith(".md")) {
    const href = ctx.resolveMd(resolvedRel);
    if (href) return withAnchor(href);
    return null;
  }
  return null;
}

// A link reference definition ("[label]: dest" optionally followed by a title).
// The lookahead excludes footnote definitions ("[^1]: prose"), whose body is prose,
// and the strict optional-title tail keeps prose like "[a]: b then c" untouched.
const REF_DEF =
  /^( {0,3}\[(?!\^)(?:\\.|[^\\[\]])+\]:[ \t]*)(<[^<>]*>|[^\s<]\S*)([ \t]+(?:"[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*$/;

// `](target)` and `](target "title")` links outside the angle-bracket form. A
// hand-rolled scan rather than a global regex: on a failed start the regex
// re-reads the same target run from every later `](` inside it, which is
// quadratic on a long line of openers. Every start inside a failed run fails
// the same way, so the scan resumes at the run's end.
const INLINE_LINK = /\]\((?!<)([^)\s]+)(\s+"[^"]*")?\)/y;

function rewriteInlineLinks(seg: string, currentRel: string, ctx: RewriteContext): string {
  let out = "";
  let last = 0;
  let i = seg.indexOf("](");
  while (i !== -1) {
    INLINE_LINK.lastIndex = i;
    const m = INLINE_LINK.exec(seg);
    if (m) {
      const next = rewriteTarget(m[1] as string, currentRel, ctx);
      if (next) {
        out += `${seg.slice(last, i)}](${next}${m[2] ?? ""})`;
        last = i + m[0].length;
      }
      i = seg.indexOf("](", i + m[0].length);
      continue;
    }
    let runEnd = i + 2;
    if (seg[runEnd] !== "<") {
      while (runEnd < seg.length && seg[runEnd] !== ")" && !/\s/.test(seg[runEnd] as string))
        runEnd++;
    }
    i = seg.indexOf("](", Math.max(i + 1, runEnd));
  }
  return out + seg.slice(last);
}

function rewriteLine(line: string, currentRel: string, ctx: RewriteContext): string {
  // A reference definition owns the whole line, so handle it before the inline
  // scan; a dead target still routes through ctx so the resolvers record issues.
  const def = REF_DEF.exec(line);
  if (def) {
    const raw = def[2] as string;
    const bracketed = raw.startsWith("<");
    const next = rewriteTarget(bracketed ? raw.slice(1, -1) : raw, currentRel, ctx);
    if (next === null) return line;
    return `${def[1] as string}${bracketed ? `<${next}>` : next}${def[3] ?? ""}`;
  }
  // Route the replacers through the inline-code scanner so a link inside "..." stays verbatim.
  return mapOutsideInlineCode(line, (seg) => {
    // Angle-bracket destinations first (they may contain spaces the plain form cannot).
    let out = seg.replace(
      /(\]\()<([^<>]*)>(\s+"[^"]*")?(\))/g,
      (full, open, target, title, close) => {
        const next = rewriteTarget(target, currentRel, ctx);
        return next ? `${open}<${next}>${title || ""}${close}` : full;
      },
    );
    // (?!<) keeps this matcher off the angle-bracket form the replacer above just
    // emitted: without it, a rewritten "](<href>)" is scanned again with the "<>"
    // included in the target, and an href holding a ".md#anchor" (a sourceLink
    // rewrite) re-enters resolveMd as garbage and records a spurious issue.
    out = rewriteInlineLinks(out, currentRel, ctx);
    out = out.replace(/\b(src|href)=("|')([^"']+)\2/g, (full, attr, q, target) => {
      const next = rewriteTarget(target, currentRel, ctx);
      return next ? `${attr}=${q}${next}${q}` : full;
    });
    // Unquoted attribute values (ended by whitespace, ">", or another delimiter);
    // the lookahead leaves the quoted form to the replacer above. Rewrites are
    // emitted quoted, the .mdx-safe form.
    out = out.replace(/\b(src|href)=(?!["'])([^\s"'=<>`]+)/g, (full, attr, target) => {
      const next = rewriteTarget(target, currentRel, ctx);
      return next ? `${attr}="${next}"` : full;
    });
    return out;
  });
}

// Rewrite Markdown links (inline and reference-style) and inline HTML src/href;
// skip fenced and inline code.
export function rewriteContent(content: string, currentRel: string, ctx: RewriteContext): string {
  return mapLines(content, (line, info) =>
    info.prose ? rewriteLine(line, currentRel, ctx) : line,
  );
}
