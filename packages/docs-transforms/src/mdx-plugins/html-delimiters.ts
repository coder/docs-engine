// Raw-HTML `<div>` delimiter arithmetic, shared by the plugins that convert a
// `<div ...>` block into a component (tabs, conditional-content gates).
//
// Remark groups contiguous raw-HTML lines into one `html` node, so a delimiter
// can share its node with real content. These helpers let a plugin find the
// node holding the balancing `</div>` and split it at exactly that tag, so the
// residual content is re-injected instead of dropped with the delimiter.

// Net `<div>` nesting change contributed by a raw html node's text. Tag matching
// here and in `splitAtClosingDiv` is deliberately approximate: it assumes
// well-formed `<div ...>` tags and no `>` inside attribute values.
export function divDelta(value: string): number {
  const opens = (value.match(/<div\b/gi) ?? []).length;
  const closes = (value.match(/<\/div>/gi) ?? []).length;
  return opens - closes;
}

// Split a raw-HTML node at the `</div>` that returns the running `<div>` depth
// to zero (given the depth entering this node). Content before that tag belongs
// to the block; content after it is a sibling that follows the block. The
// `</div>` delimiter itself is dropped. `closed` reports whether the balancing
// tag was found in this value at all.
export function splitAtClosingDiv(
  value: string,
  enterDepth: number,
): { before: string; after: string; closed: boolean } {
  const tag = /<div\b[^>]*>|<\/div>/gi;
  let depth = enterDepth;
  for (let m = tag.exec(value); m !== null; m = tag.exec(value)) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth <= 0) {
      return {
        before: value.slice(0, m.index),
        after: value.slice(m.index + m[0].length),
        closed: true,
      };
    }
  }
  return { before: value, after: "", closed: false };
}
