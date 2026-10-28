const escapePointer = (key: string) => key.replace(/~/g, "~0").replace(/\//g, "~1");

/**
 * The JSON pointer of the first `$ref` that is not an in-document reference
 * (`#/...`), or `undefined` when there is none. An OpenAPI bundler fetches or
 * reads any other reference at build time, so an API document has to be
 * rejected before it reaches one.
 */
export function findExternalRef(value: unknown, pointer = ""): string | undefined {
  if (Array.isArray(value)) {
    for (const [index, item] of value.entries()) {
      const found = findExternalRef(item, `${pointer}/${index}`);
      if (found !== undefined) return found;
    }
  } else if (typeof value === "object" && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      const at = `${pointer}/${escapePointer(key)}`;
      if (key === "$ref" && (typeof child !== "string" || !child.startsWith("#/"))) return at;
      const found = findExternalRef(child, at);
      if (found !== undefined) return found;
    }
  }
  return undefined;
}

/** Throws, naming the JSON pointer, when the document holds a `$ref` that is not `#/...`. */
export function assertInDocumentRefs(document: unknown, label: string): void {
  const pointer = findExternalRef(document);
  if (pointer !== undefined) {
    throw new Error(`${label}: $ref at ${pointer || "/"} is not an in-document reference (#/...)`);
  }
}
