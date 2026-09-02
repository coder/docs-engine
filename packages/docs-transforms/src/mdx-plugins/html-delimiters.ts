// The one home of the raw-HTML tag tokenizer (DOCS-846), shared by every
// consumer that must agree on what a tag is:
//
// - the plugins that convert a `<div ...>` block into a component (tabs,
//   conditional-content gates) use `divDelta`/`splitAtClosingDiv` to find the
//   raw-HTML node holding the balancing `</div>` and split it at exactly that
//   tag, so residual content sharing the node is re-injected, never dropped;
// - the sync-time marker validator (`conditional-markers`) uses `scanTags` to
//   find the tags that carry a gate/var attribute, with the same view of
//   comments, quoted values, and raw text as the rewrite it validates;
// - the line-oriented structural scan in `transform.ts` (`scanHtmlContent`)
//   shares the primitives below (`tagTerminator`, the raw-text element list)
//   rather than the whole scanner: it walks Markdown source line by line with
//   fence/inline-code masking and cross-line pending-tag state, whereas the
//   scanner here tokenizes one already-parsed raw html node's value. Two
//   drivers, one tokenizer state machine and one element vocabulary.
//
// Two copies of this logic have disagreed before, and each disagreement was a
// real defect (a `</div>` inside a quoted attribute closing a Gate early;
// `plaintext` handled by one scanner and not the other). Add tokenizer
// behavior here, never beside a consumer.

// Elements whose content the HTML tokenizer emits as text, not markup (raw text
// and escapable raw text), so a literal `</div>` inside one never counts. The
// pipeline's parser (parse5 via rehype-raw) runs with `scriptingEnabled: false`,
// which still treats `noembed`/`noframes` content as raw text unconditionally —
// verified by direct parse5 probe. `noscript` is deliberately absent: with
// scripting off its content IS parsed as markup, so a `</div>` inside it really
// closes. `pre` is deliberately absent for the same reason. `plaintext` is not
// in this set because no end tag exists for it; see `PLAINTEXT_ELEMENT`.
export const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set([
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
]);

// `<plaintext>` switches the tokenizer to raw text until EOF — no end tag
// exists (`</plaintext>` is content), so nothing after it is markup again.
// parse5 agrees: it force-closes nothing and swallows the rest of the document
// as text. Every consumer treats it as raw text that can never be closed:
// `scanTags` bails (an enclosing div can never close again, so the block fails
// closed), and `scanHtmlContent` reports it as an unclosed raw-text element.
// Before DOCS-846 the two scanners diverged here — one bailed, the other let it
// pass as an ordinary tag — which is exactly the class of drift this module
// exists to end.
export const PLAINTEXT_ELEMENT = "plaintext";

/** Whether `name` (lowercased) opens raw text: the listed elements or `plaintext`. */
export function isRawTextElement(name: string): boolean {
  return name === PLAINTEXT_ELEMENT || RAW_TEXT_ELEMENTS.has(name);
}

// Index of the first ">" in `text` at or after `pos` that is outside quoted
// attribute values (per parse5, a quoted value may contain ">"), or null when
// the text ends first. A quote opens a value ONLY in attribute-value position:
// parse5 enters the quoted state from "before attribute value", i.e. directly
// after "=" with optional whitespace. A stray quote anywhere else (`<your
// team's name>` in prose, `class=it's`) is an attribute-name/unquoted-value
// character and must not hide the tag's ">" and swallow the rest of the input.
// `quote` and `expectValue` carry the state in and out so a line-oriented
// caller can resume a tag that spans lines.
export function tagTerminator(
  text: string,
  pos: number,
  quote: string | null,
  expectValue: boolean,
): { end: number | null; quote: string | null; expectValue: boolean } {
  let q = quote;
  let expect = expectValue;
  for (let k = pos; k < text.length; k++) {
    const c = text[k] as string;
    if (q !== null) {
      if (c === q) q = null;
    } else if (expect) {
      if (c === '"' || c === "'") {
        q = c;
        expect = false;
      } else if (c === ">") {
        return { end: k, quote: null, expectValue: false };
      } else if (!/\s/.test(c)) {
        // An unquoted value begins; quotes inside it are literal characters.
        expect = false;
      }
    } else if (c === "=") {
      expect = true;
    } else if (c === ">") {
      return { end: k, quote: null, expectValue: false };
    }
  }
  return { end: null, quote: q, expectValue: expect };
}

// One tag found by `scanTags`: its character range in the scanned value, its
// lowercased element name, and whether it is an end tag.
export type HtmlTag = { index: number; end: number; name: string; close: boolean };

// The tags scanned out of one raw html node, plus whether the scan bailed on
// malformed or unterminated markup before reaching the end of the value.
export type TagScan = { tags: HtmlTag[]; bailed: boolean };

// Tokenize a raw html node's text into its tags. HTML comments, bogus
// comments, quoted attribute values, and raw-text element content (`<style>`,
// `<script>`, …) are skipped, so a literal `</div>` inside any of them never
// counts — a phantom close would end a tabs (or Gate) block early and emit the
// rest of the block as ungated siblings. A tag, comment, or raw-text element
// left unterminated in this value marks the scan `bailed`: malformed input
// must fail CLOSED, and the callers translate `bailed` into "this block can
// never close" (see `divDelta` and `splitAtClosingDiv`) — a tabs marker is then
// left un-rewritten, and a gate swallows every remaining sibling (see
// `buildGate`). Anything weaker fails open: merely truncating the scan drops
// opens not yet emitted, and inflating depth by a fixed amount is outrun by a
// value holding more closes than the inflation — either way the block closes
// early at a later, unrelated `</div>`.
export function scanTags(value: string): TagScan {
  const tags: HtmlTag[] = [];
  let i = 0;
  while (i < value.length) {
    const lt = value.indexOf("<", i);
    if (lt === -1) break;
    if (value.startsWith("<!--", lt)) {
      // `<!-->` and `<!--->` are complete (empty) comments per the spec; the
      // `indexOf` below would never terminate them.
      if (value.startsWith("<!-->", lt)) {
        i = lt + 5;
        continue;
      }
      if (value.startsWith("<!--->", lt)) {
        i = lt + 6;
        continue;
      }
      const end = value.indexOf("-->", lt + 4);
      if (end === -1) return { tags, bailed: true };
      i = end + 3;
      continue;
    }
    // `<?` and every `<!` form other than `<!--` (doctype, `<![CDATA[`, `<!x`)
    // open a bogus comment per the HTML spec, consumed through the first `>` —
    // a spec-compliant parser (parse5 in rehype-raw, browsers) swallows any
    // literal `</div>` inside one, so counting it here would be a phantom
    // close. `</` followed by anything but a tag name is the same construct
    // (and `</>` is dropped whole). CommonMark hands these to the plugin as
    // raw html blocks (types 3-5), so they must be skipped, not counted; with
    // no terminating `>` the scan ends, failing closed.
    const next = value[lt + 1];
    if (
      next === "!" ||
      next === "?" ||
      (next === "/" && !/^[a-zA-Z]$/.test(value[lt + 2] ?? ""))
    ) {
      const end = value.indexOf(">", lt + 2);
      if (end === -1) return { tags, bailed: true };
      i = end + 1;
      continue;
    }
    const name = /^\/?[a-zA-Z][a-zA-Z0-9-]*/.exec(value.slice(lt + 1))?.[0];
    if (!name) {
      i = lt + 1;
      continue;
    }
    // Advance to the tag's real `>`, honoring quoted attribute values on every
    // tag (an `alt="</div>"` on an <img> must not count either). Like the HTML
    // tokenizer, only enter a quoted state in attribute-value position — right
    // after `=`, whitespace allowed. A quote anywhere else (`class=it's`) is
    // ordinary unquoted-value text and the tag still ends at the next `>`.
    const { end: j } = tagTerminator(value, lt + 1 + name.length, null, false);
    if (j === null) return { tags, bailed: true };
    const close = name.startsWith("/");
    const lower = (close ? name.slice(1) : name).toLowerCase();
    tags.push({ index: lt, end: j + 1, name: lower, close });
    i = j + 1;
    if (close) continue;
    // `<plaintext>` is raw text until EOF with no end tag, so the enclosing div
    // can never close again. Treat it like any unterminated construct.
    if (lower === PLAINTEXT_ELEMENT) return { tags, bailed: true };
    // Raw-text and escapable-raw-text elements: the tokenizer emits their
    // content as text, so a literal `</div>` inside one must never count. Only
    // the matching end tag (`</style` + whitespace, `/`, or `>`) leaves that
    // state; with none present the construct is unterminated and the scan ends
    // fail-closed like any other.
    if (RAW_TEXT_ELEMENTS.has(lower)) {
      const closeTag = new RegExp(`</${lower}[\\s/>]`, "i").exec(value.slice(i));
      if (!closeTag) return { tags, bailed: true };
      i += closeTag.index;
    }
  }
  return { tags, bailed: false };
}

// One `<div ...>` or `</div>` tag found by `scanDivTags`: its character range
// in the scanned value and whether it opens or closes a div.
type DivTag = { index: number; end: number; open: boolean };

// The div tags scanned out of one raw html node, plus whether the scan bailed on
// malformed or unterminated markup before reaching the end of the value.
type DivScan = { tags: DivTag[]; bailed: boolean };

// The `<div>`/`</div>` tags that count toward nesting depth: `scanTags`
// narrowed to divs, `bailed` carried through unchanged.
function scanDivTags(value: string): DivScan {
  const scan = scanTags(value);
  const tags: DivTag[] = [];
  for (const tag of scan.tags) {
    if (tag.name === "div") tags.push({ index: tag.index, end: tag.end, open: !tag.close });
  }
  return { tags, bailed: scan.bailed };
}

// Net `<div>` nesting change contributed by a raw html node's text. Malformed
// or unterminated markup returns `Infinity`: the poisoned depth can never
// return to zero no matter how many `</div>`s later nodes contribute, so the
// enclosing tabs/Gate block is never closed by a later, unrelated `</div>`.
// A finite inflation would not be enough — a following node holding more
// closes than the inflation covers would still close the block early.
export function divDelta(value: string): number {
  const scan = scanDivTags(value);
  if (scan.bailed) return Number.POSITIVE_INFINITY;
  let delta = 0;
  for (const tag of scan.tags) delta += tag.open ? 1 : -1;
  return delta;
}

// Split a raw-HTML node at the `</div>` that returns the running `<div>` depth
// to zero (given the depth entering this node). Content before that tag belongs
// to the block; content after it is a sibling that follows the block. The
// `</div>` delimiter itself is dropped. `closed` reports whether the balancing
// tag was found in this value at all. A value holding malformed or unterminated
// markup never closes, even at a balancing tag scanned before the bad region —
// mirroring `divDelta`'s poisoned depth, so every caller agrees the block stays
// unclosed and the marker is left un-rewritten.
export function splitAtClosingDiv(
  value: string,
  enterDepth: number,
): { before: string; after: string; closed: boolean } {
  const scan = scanDivTags(value);
  if (!scan.bailed) {
    let depth = enterDepth;
    for (const tag of scan.tags) {
      depth += tag.open ? 1 : -1;
      if (depth <= 0) {
        return {
          before: value.slice(0, tag.index),
          after: value.slice(tag.end),
          closed: true,
        };
      }
    }
  }
  return { before: value, after: "", closed: false };
}
