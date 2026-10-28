import {
  assertInDocumentRefs,
  type DocFile,
  type DocSource,
  type ManifestNode,
} from "@coder/docs-config";
import { buildDirRoutes, mapMdPath } from "@coder/docs-transforms";
import GithubSlugger from "github-slugger";
import { validate } from "oas-validator";
import { convertObj } from "swagger2openapi";
import { HTTP_METHODS } from "./http-methods.js";

type Json = Record<string, unknown>;

export interface OpenApiOperationRef {
  method: string;
  path: string;
}

/**
 * The REST API reference built from coder/coder's Swagger 2.0 document: the
 * OpenAPI 3 document the pages render from, the page route of every
 * operation, and the old single-page anchors each tag page and the schemas
 * page redirect to.
 */
export interface OpenApiReference {
  document: Json;
  operations: Record<string, OpenApiOperationRef>;
  anchors: Record<string, Record<string, string>>;
  warnings: string[];
}

export interface ApplyOpenApiReferenceOptions {
  /** The docs-relative directory of the generated reference; defaults to `reference/api`. */
  dir?: string;
  /** The server URL template the try-it panel sends to; the reader fills in `{deployment}`. */
  server?: { url: string; variables?: Record<string, { default: string; description?: string }> };
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const tagSlug = (tag: string): string => tag.toLowerCase().replace(/[^a-z0-9]/g, "");

// Summaries are plain text: escape what Markdown would read as link, table, or emphasis syntax.
const linkText = (text: string): string =>
  text
    .replace(/[\\`*_[\]<>|]/g, (char) => `\\${char}`)
    .replace(/\s+/g, " ")
    .trim();

const frontmatter = (title: string, method?: string): string =>
  `---\ntitle: ${JSON.stringify(title)}\n${method ? `_openapi:\n  method: ${method}\n` : ""}---\n\n`;

function collectRefs(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, into);
  } else if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (key === "$ref" && typeof child === "string") into.add(child);
      else collectRefs(child, into);
    }
  }
}

const SCHEMA_REF = "#/components/schemas/";

/** Each schema an operation reaches, with how many `$ref` hops away it is. */
function schemaDepths(roots: unknown, schemas: Json): Map<string, number> {
  const depths = new Map<string, number>();
  let frontier = new Set<string>();
  collectRefs(roots, frontier);
  for (let depth = 0; frontier.size > 0; depth++) {
    const next = new Set<string>();
    for (const ref of frontier) {
      if (!ref.startsWith(SCHEMA_REF)) continue;
      const name = ref.slice(SCHEMA_REF.length);
      if (depths.has(name)) continue;
      depths.set(name, depth);
      collectRefs(schemas[name], next);
    }
    frontier = next;
  }
  return depths;
}

/** Converts Swagger 2.0 to OpenAPI 3, repairs the defects that make it invalid, and validates it. */
export async function convertSwagger(
  swagger: unknown,
): Promise<{ document: Json; warnings: string[] }> {
  const warnings: string[] = [];
  assertInDocumentRefs(swagger, "swagger.json");
  const converted = await convertObj(swagger, {
    patch: true,
    warnOnly: true,
    resolve: false,
    resolveInternal: false,
  });
  const document = converted.openapi;
  if (converted.patches) warnings.push(`swagger2openapi patched ${converted.patches} defect(s)`);
  for (const warning of converted.warnings ?? [])
    warnings.push(`swagger2openapi: ${JSON.stringify(warning)}`);

  const components = isObject(document.components) ? document.components : {};
  const schemes = isObject(components.securitySchemes) ? components.securitySchemes : {};
  for (const [route, item] of Object.entries(isObject(document.paths) ? document.paths : {})) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      if (Array.isArray(operation.security)) {
        operation.security = operation.security.filter((requirement) => {
          const unknown = Object.keys(isObject(requirement) ? requirement : {}).filter(
            (name) => !(name in schemes),
          );
          for (const name of unknown) {
            warnings.push(
              `${method.toUpperCase()} ${route}: security scheme ${name} is not defined; dropped`,
            );
          }
          return unknown.length === 0;
        });
      }
      if (Array.isArray(operation.parameters)) {
        operation.parameters = operation.parameters.filter((parameter) => {
          if (!isObject(parameter) || parameter.in !== "path") return true;
          if (route.includes(`{${String(parameter.name)}}`)) return true;
          warnings.push(
            `${method.toUpperCase()} ${route}: path parameter ${String(parameter.name)} is not in the path; dropped`,
          );
          return false;
        });
      }
    }
  }

  assertInDocumentRefs(document, "the converted OpenAPI document");
  const result = await validate(document, {
    lint: false,
    prettify: false,
    warnOnly: true,
    resolve: false,
  });
  if (!result.valid) throw new Error("the converted OpenAPI document is not valid");
  return { document, warnings };
}

/**
 * Replaces the generated single-page-per-tag API reference in a version's
 * `DocSource` with one page per operation, grouped by tag, rendered from the
 * version's Swagger document. `reference/api/index.md` is kept. Each tag page
 * becomes a list of its endpoints and the schemas page a list of schemas with
 * the endpoint that uses each, so links to either still land; the old anchors
 * are returned for a client-side redirect.
 */
export async function applyOpenApiReference(
  source: DocSource,
  swagger: unknown,
  options: ApplyOpenApiReferenceOptions = {},
): Promise<{ source: DocSource; reference: OpenApiReference }> {
  const dir = options.dir ?? "reference/api";
  const { document, warnings } = await convertSwagger(swagger);
  document.servers = [
    options.server ?? {
      url: "{deployment}",
      variables: {
        deployment: {
          default: "https://coder.example.com",
          description: "The URL of your Coder deployment",
        },
      },
    },
  ];

  const paths = isObject(document.paths) ? document.paths : {};
  const components = isObject(document.components) ? document.components : {};
  const schemas = isObject(components.schemas) ? components.schemas : {};
  const tagInfo = new Map<string, string | undefined>();
  for (const tag of Array.isArray(document.tags) ? document.tags : []) {
    if (isObject(tag) && typeof tag.name === "string") {
      tagInfo.set(tag.name, typeof tag.description === "string" ? tag.description : undefined);
    }
  }

  interface Op {
    method: string;
    path: string;
    summary: string;
    description?: string;
    deprecated: boolean;
    file: string;
    depths: Map<string, number>;
  }
  const byTag = new Map<string, { slugger: GithubSlugger; ops: Op[] }>();
  for (const [route, item] of Object.entries(paths)) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      const apidocgen = operation["x-apidocgen"];
      if (isObject(apidocgen) && apidocgen.skip === true) continue;
      const tag =
        Array.isArray(operation.tags) && typeof operation.tags[0] === "string"
          ? operation.tags[0]
          : "General";
      let group = byTag.get(tag);
      if (!group) byTag.set(tag, (group = { slugger: new GithubSlugger(), ops: [] }));
      const summary =
        typeof operation.summary === "string"
          ? operation.summary
          : `${method.toUpperCase()} ${route}`;
      group.ops.push({
        method,
        path: route,
        summary,
        description: typeof operation.description === "string" ? operation.description : undefined,
        deprecated: operation.deprecated === true,
        file: `${dir}/${tagSlug(tag)}/${group.slugger.slug(summary)}.md`,
        depths: schemaDepths([operation, item.parameters], schemas),
      });
    }
  }

  const generated = new Map<string, string>();
  const tagFile = (tag: string) => `${dir}/${tagSlug(tag)}.md`;
  for (const [tag, { ops }] of byTag) {
    const items = ops.map(
      (op) =>
        `- [${linkText(op.summary)}](./${op.file.slice(dir.length + 1)}): \`${op.method.toUpperCase()} ${op.path}\``,
    );
    const description = tagInfo.get(tag);
    generated.set(
      tagFile(tag),
      `${frontmatter(tag)}${description ? `${description}\n\n` : ""}${items.join("\n")}\n`,
    );
    for (const op of ops) {
      const lines = [`\`${op.method.toUpperCase()} ${op.path}\``];
      if (op.deprecated) lines.push("This endpoint is deprecated.");
      if (op.description) lines.push(op.description);
      generated.set(op.file, `${frontmatter(op.summary, op.method)}${lines.join("\n\n")}\n`);
    }
  }

  const allOps = [...byTag.values()].flatMap((group) => group.ops);
  const schemaRows: string[] = [];
  const schemaTargets = new Map<string, Op>();
  const schemaSlugger = new GithubSlugger();
  const schemaAnchors: Record<string, string> = {};
  for (const name of Object.keys(schemas)) {
    let best: Op | undefined;
    let bestDepth = Number.POSITIVE_INFINITY;
    for (const op of allOps) {
      const depth = op.depths.get(name);
      if (depth !== undefined && depth < bestDepth) {
        best = op;
        bestDepth = depth;
      }
    }
    const anchor = schemaSlugger.slug(name);
    if (best) {
      schemaTargets.set(anchor, best);
      schemaRows.push(
        `| \`${name}\` | [${linkText(best.summary)}](./${best.file.slice(dir.length + 1)}) |`,
      );
    } else {
      schemaRows.push(`| \`${name}\` | Not used by a documented endpoint |`);
    }
  }
  const schemasFile = `${dir}/schemas.md`;
  generated.set(
    schemasFile,
    `${frontmatter("Schemas")}Each endpoint's page documents the request and response schemas it uses. This table names, for each schema, the endpoint page that shows it most directly.\n\n| Schema | Shown on |\n| --- | --- |\n${schemaRows.join("\n")}\n`,
  );

  const files: DocFile[] = [
    ...source.files.filter((file) => !generated.has(file.path)),
    ...[...generated].map(([path, content]) => ({ path, content })),
  ];

  const manifestPath = (file: string) => `./${file}`;
  const routes = structuredClone(source.manifest.routes);
  const findNode = (nodes: ManifestNode[]): ManifestNode | undefined => {
    for (const node of nodes) {
      if (node.path === manifestPath(`${dir}/index.md`)) return node;
      const found = node.children && findNode(node.children);
      if (found) return found;
    }
    return undefined;
  };
  const apiNode = findNode(routes);
  if (!apiNode) throw new Error(`the manifest has no ${dir}/index.md node`);
  const children = apiNode.children ?? [];
  for (const [tag, { ops }] of byTag) {
    const opChildren = ops.map((op) => ({ title: op.summary, path: manifestPath(op.file) }));
    const existing = children.find((child) => child.path === manifestPath(tagFile(tag)));
    if (existing) existing.children = opChildren;
    else {
      warnings.push(`tag ${tag} has no manifest entry; appended`);
      children.push({ title: tag, path: manifestPath(tagFile(tag)), children: opChildren });
    }
  }
  apiNode.children = children;

  const mdPaths = files.map((file) => file.path).filter((path) => path.endsWith(".md"));
  const dirRoutes = buildDirRoutes(mdPaths);
  const routeOf = (file: string) => mapMdPath(file, dirRoutes).route;
  const operations: Record<string, OpenApiOperationRef> = {};
  const anchors: Record<string, Record<string, string>> = {};
  for (const [tag, { ops }] of byTag) {
    const tagAnchors: Record<string, string> = {};
    for (const op of ops) {
      const route = routeOf(op.file);
      operations[route] = { method: op.method, path: op.path };
      tagAnchors[route.slice(route.lastIndexOf("/") + 1)] = route;
    }
    anchors[routeOf(tagFile(tag))] = tagAnchors;
  }
  for (const [anchor, op] of schemaTargets) schemaAnchors[anchor] = routeOf(op.file);
  anchors[routeOf(schemasFile)] = schemaAnchors;

  return {
    source: { ...source, files, manifest: { ...source.manifest, routes } },
    reference: { document, operations, anchors, warnings },
  };
}
