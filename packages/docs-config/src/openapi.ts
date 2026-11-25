import { isObject, type JsonObject } from "./json.js";

/** Adds every string `$ref` under `value` to `into`. */
export function collectRefs(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, into);
  } else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "$ref" && typeof child === "string") into.add(child);
      else collectRefs(child, into);
    }
  }
}

/** The operation keys of an OpenAPI path item, in the order the reference lists them. */
export const HTTP_METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
  "trace",
] as const;

export type HttpMethod = (typeof HTTP_METHODS)[number];

const HTTP_METHOD_SET: ReadonlySet<unknown> = new Set(HTTP_METHODS);

export const isHttpMethod = (value: unknown): value is HttpMethod => HTTP_METHOD_SET.has(value);

/** The docs-relative directory of the generated REST API reference. */
export const API_REFERENCE_DIR = "reference/api";

const API_REFERENCE_SLUGS = API_REFERENCE_DIR.split("/");

/** Whether a page slug is the API reference's landing page or a page under it. */
export const isApiReferenceSlug = (slugs: readonly string[]): boolean =>
  API_REFERENCE_SLUGS.every((segment, index) => slugs[index] === segment);

/** The variable the code samples and the setup section read the deployment URL from. */
export const DEPLOYMENT_URL_ENV = "CODER_URL";
/** The variable the code samples and the setup section read the session token from. */
export const SESSION_TOKEN_ENV = "CODER_SESSION_TOKEN";
/** The header coderd reads a session token from. */
export const SESSION_TOKEN_HEADER = "Coder-Session-Token";

/** The OpenAPI path item and method an operation page renders. */
export interface OpenApiOperationRef {
  method: HttpMethod;
  path: string;
}

/** An operation's card on the landing page. */
export interface OpenApiLandingOperation {
  route: string;
  title: string;
  method: HttpMethod;
  /** The OpenAPI path, shown as the card's route. */
  path: string;
  /** Set only on a deprecated operation; the cards sort it last and mark it. */
  deprecated?: true;
  description?: string;
}

/** A tag's cards, under a heading of their own, in sidebar order. */
export interface OpenApiLandingSection {
  title: string;
  id: string;
  /** The tag page's route, which shows the same cards. */
  route: string;
  /** The tag's description as plain paragraphs separated by blank lines, shown above its cards on the tag page. */
  description?: string;
  operations: OpenApiLandingOperation[];
}

/** The landing page: its route, its setup section's id, and its card sections. */
export interface OpenApiLanding {
  route: string;
  setupId: string;
  sections: OpenApiLandingSection[];
}

/** One row of the schemas page: a schema and the operation page that shows it most directly, if any does. */
export interface OpenApiSchemaRow {
  name: string;
  operation?: { title: string; route: string };
}

/** The schemas page: its route and its rows. */
export interface OpenApiSchemas {
  route: string;
  rows: OpenApiSchemaRow[];
}

/**
 * One version's REST API reference data, as the sync writes it and the page
 * renderer reads it: the OpenAPI 3 document, each operation page's route, the
 * old single-page anchors, and the landing and schemas pages.
 */
export interface OpenApiPagesData {
  document: JsonObject;
  operations: Record<string, OpenApiOperationRef>;
  anchors: Record<string, Record<string, string>>;
  landing: OpenApiLanding;
  schemas: OpenApiSchemas;
}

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
  } else if (isObject(value)) {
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
