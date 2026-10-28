import {
  assertInDocumentRefs,
  type DocFile,
  type DocSource,
  type ManifestNode,
} from "@coder/docs-config";
import { buildDirRoutes, findHeadings, mapMdPath, parseFrontmatter } from "@coder/docs-transforms";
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
  landing: OpenApiLanding;
  schemas: OpenApiSchemas;
  warnings: string[];
}

/** The schemas page: its route, and each schema with the operation page that shows it most directly. */
export interface OpenApiSchemas {
  route: string;
  rows: { name: string; operation?: { title: string; route: string } }[];
}

/** An operation's card on the landing page. */
export interface LandingOperation {
  route: string;
  title: string;
  method: string;
  description?: string;
}

/** A tag's cards, under a heading of their own, in sidebar order. */
export interface LandingSection {
  title: string;
  id: string;
  operations: LandingOperation[];
}

/** The landing page (`index.md`): its route, its setup section's id, and its card sections. */
export interface OpenApiLanding {
  route: string;
  setupId: string;
  sections: LandingSection[];
}

export interface ApplyOpenApiReferenceOptions {
  /** The docs-relative directory of the generated reference; defaults to `reference/api`. */
  dir?: string;
  /** The server URL template the try-it panel sends to; the reader fills in `{deployment}`. */
  server?: { url: string; variables?: Record<string, { default: string; description?: string }> };
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const UNNAMEABLE = "has no characters to name its page by";

export const tagSlug = (tag: string): string => tag.toLowerCase().replace(/[^a-z0-9]/g, "");

// Summaries are plain text: escape what Markdown would read as link, table, or emphasis syntax.
const linkText = (text: string): string =>
  text
    .replace(/[\\`*_[\]<>|]/g, (char) => `\\${char}`)
    .replace(/\s+/g, " ")
    .trim();

/** `text` as one Markdown code span, fenced by a backtick run longer than any inside it. */
function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^[`\s]|[`\s]$/.test(text) ? " " : "";
  return `${fence}${pad}${text}${pad}${fence}`;
}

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

/** Older coder/coder documents give `/api/v2` as `basePath`; the samples and pages need it in each path. */
function withBasePathInPaths(swagger: unknown): unknown {
  if (!isObject(swagger) || typeof swagger.basePath !== "string" || !isObject(swagger.paths)) {
    return swagger;
  }
  let base = swagger.basePath;
  while (base.endsWith("/")) base = base.slice(0, -1);
  const { basePath: _, ...rest } = swagger;
  return {
    ...rest,
    paths: Object.fromEntries(
      Object.entries(swagger.paths).map(([route, item]) => [`${base}${route}`, item]),
    ),
  };
}

/** Schemes coderd authenticates with but its Swagger document never declares, as `httpmw` reads them. */
const UNDECLARED_SCHEMES: Record<string, Json> = {
  CoderProvisionerKey: { type: "apiKey", in: "header", name: "Coder-Provisioner-Daemon-Key" },
};

/** Converts Swagger 2.0 to OpenAPI 3, repairs the defects that make it invalid, and validates it. */
export async function convertSwagger(
  swagger: unknown,
): Promise<{ document: Json; warnings: string[] }> {
  const warnings: string[] = [];
  assertInDocumentRefs(swagger, "swagger.json");
  const converted = await convertObj(withBasePathInPaths(swagger), {
    patch: true,
    warnOnly: true,
    resolve: false,
    resolveInternal: false,
  });
  const document = converted.openapi;
  if (converted.patches) warnings.push(`swagger2openapi patched ${converted.patches} defect(s)`);
  for (const warning of converted.warnings ?? [])
    warnings.push(`swagger2openapi: ${JSON.stringify(warning)}`);

  if (!isObject(document.components)) document.components = {};
  const components = document.components as Json;
  if (!isObject(components.securitySchemes)) components.securitySchemes = {};
  const schemes = components.securitySchemes as Json;
  for (const [route, item] of Object.entries(isObject(document.paths) ? document.paths : {})) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const operation = item[method];
      if (!isObject(operation)) continue;
      if (Array.isArray(operation.security)) {
        operation.security = operation.security.filter((requirement) => {
          const unknown = Object.keys(isObject(requirement) ? requirement : {}).filter((name) => {
            if (Object.hasOwn(schemes, name)) return false;
            if (!Object.hasOwn(UNDECLARED_SCHEMES, name)) return true;
            schemes[name] = UNDECLARED_SCHEMES[name];
            return false;
          });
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

  await assertConvertedDocument(document);
  return { document, warnings };
}

/** Throws when a converted document holds a `$ref` the renderer's bundler would fetch or read, or is not valid OpenAPI. */
export async function assertConvertedDocument(document: Json): Promise<void> {
  assertInDocumentRefs(document, "the converted OpenAPI document");
  const result = await validate(document, {
    lint: false,
    prettify: false,
    warnOnly: true,
    resolve: false,
  });
  if (!result.valid) throw new Error("the converted OpenAPI document is not valid");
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
      if (!tagSlug(tag)) throw new Error(`tag ${JSON.stringify(tag)} ${UNNAMEABLE}`);
      let group = byTag.get(tag);
      if (!group) byTag.set(tag, (group = { slugger: new GithubSlugger(), ops: [] }));
      const summary =
        typeof operation.summary === "string"
          ? operation.summary
          : `${method.toUpperCase()} ${route}`;
      const slug = group.slugger.slug(summary);
      if (!slug) throw new Error(`summary ${JSON.stringify(summary)} ${UNNAMEABLE}`);
      group.ops.push({
        method,
        path: route,
        summary,
        description: typeof operation.description === "string" ? operation.description : undefined,
        deprecated: operation.deprecated === true,
        file: `${dir}/${tagSlug(tag)}/${slug}.md`,
        depths: schemaDepths([operation, item.parameters], schemas),
      });
    }
  }

  const generated = new Map<string, string>();
  const put = (path: string, content: string) => {
    if (generated.has(path)) throw new Error(`${path} is generated twice`);
    generated.set(path, content);
  };
  const tagFile = (tag: string) => `${dir}/${tagSlug(tag)}.md`;
  for (const [tag, { ops }] of byTag) {
    const items = ops.map(
      (op) =>
        `- [${linkText(op.summary)}](./${op.file.slice(dir.length + 1)}): ${codeSpan(`${op.method.toUpperCase()} ${op.path}`)}`,
    );
    const description = tagInfo.get(tag);
    put(
      tagFile(tag),
      `${frontmatter(tag)}${description ? `${description}\n\n` : ""}${items.join("\n")}\n`,
    );
    for (const op of ops) {
      const lines = [codeSpan(`${op.method.toUpperCase()} ${op.path}`)];
      if (op.deprecated) lines.push("This endpoint is deprecated.");
      if (op.description) lines.push(op.description);
      put(op.file, `${frontmatter(op.summary, op.method)}${lines.join("\n\n")}\n`);
    }
  }

  const allOps = [...byTag.values()].flatMap((group) => group.ops);
  const schemaRows: string[] = [];
  const schemaTargets = new Map<string, Op>();
  const schemaSlugger = new GithubSlugger();
  const schemaAnchors: Record<string, string> = {};
  const schemaList: { name: string; op?: Op }[] = [];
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
    schemaList.push(best ? { name, op: best } : { name });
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
  put(
    schemasFile,
    `${frontmatter("Schemas")}Each endpoint's page documents the request and response schemas it uses. This table names, for each schema, the endpoint page that shows it most directly.\n\n| Schema | Shown on |\n| --- | --- |\n${schemaRows.join("\n")}\n`,
  );

  const landingFile = `${dir}/index.md`;
  const landingSource = source.files.find((file) => file.path === landingFile);
  if (!landingSource) throw new Error(`the source has no ${landingFile}`);
  const landing = withSetupSection(landingSource.content);
  put(landingFile, landing.content);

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
  const fileByRoute = new Map<string, string>();
  for (const path of mdPaths) {
    const route = routeOf(path);
    const other = fileByRoute.get(route);
    if (other !== undefined && (generated.has(path) || generated.has(other))) {
      throw new Error(`${path} and ${other} share the route ${route}`);
    }
    fileByRoute.set(route, path);
  }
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

  const tagByFile = new Map([...byTag.keys()].map((tag) => [manifestPath(tagFile(tag)), tag]));
  const sections: LandingSection[] = [];
  for (const child of children) {
    const tag = child.path === undefined ? undefined : tagByFile.get(child.path);
    const group = tag === undefined ? undefined : byTag.get(tag);
    if (tag === undefined || !group) continue;
    sections.push({
      title: tag,
      id: landing.slugger.slug(tag),
      operations: group.ops.map((op) => {
        const description = firstSentence(op.description);
        return {
          route: routeOf(op.file),
          title: op.summary,
          method: op.method,
          ...(description ? { description } : {}),
        };
      }),
    });
  }

  return {
    source: { ...source, files, manifest: { ...source.manifest, routes } },
    reference: {
      document,
      operations,
      anchors,
      landing: { route: routeOf(landingFile), setupId: landing.setupId, sections },
      schemas: {
        route: routeOf(schemasFile),
        rows: schemaList.map(({ name, op }) =>
          op ? { name, operation: { title: op.summary, route: routeOf(op.file) } } : { name },
        ),
      },
      warnings,
    },
  };
}

const SETUP_HEADING = "Set up your environment";

const SETUP_SECTION = `## ${SETUP_HEADING}

The code samples on each endpoint's page read your deployment URL and a session token from two environment variables, \`CODER_URL\` and \`CODER_SESSION_TOKEN\`, the same ones the Coder CLI reads.

If you are logged in with the Coder CLI v2.31.1 or later and have \`jq\` installed, set both from your login:

\`\`\`sh
export CODER_URL="$(coder whoami -o json | jq -r '.[0].url')"
export CODER_SESSION_TOKEN="$(coder login token)"
\`\`\`

For scripts and CI, create a long-lived token instead, with \`coder tokens create\` or under **Settings** > **Tokens** in the dashboard:

\`\`\`sh
coder tokens create --name ci --lifetime 30d
\`\`\`

Store the token in your secret store, and set the variables from it where the script runs:

\`\`\`sh
export CODER_URL="https://coder.example.com"
export CODER_SESSION_TOKEN="$(cat /run/secrets/coder-token)"
\`\`\`

Keep the token out of your shell history and out of committed files.
`;

/**
 * The landing page with the environment setup section before its first
 * section, and a slugger that has seen every heading the rendered page will
 * have, so the setup and card section ids match the page's own.
 */
function withSetupSection(content: string): {
  content: string;
  setupId: string;
  slugger: GithubSlugger;
} {
  const { endLine } = parseFrontmatter(content);
  const lines = content.split("\n");
  // The sync drops the H1, so it never takes a slug.
  const headings = findHeadings(lines.slice(endLine).join("\n"))
    .filter((heading) => heading.depth > 1)
    .map((heading) => ({ ...heading, line: heading.line + endLine }));
  const at = headings.find((heading) => heading.depth === 2)?.line;
  const slugger = new GithubSlugger();
  let setupId: string | undefined;
  for (const heading of headings) {
    if (heading.line === at) setupId = slugger.slug(SETUP_HEADING);
    slugger.slug(heading.text);
  }
  setupId ??= slugger.slug(SETUP_HEADING);
  const next =
    at === undefined
      ? `${content.trimEnd()}\n\n${SETUP_SECTION}`
      : [...lines.slice(0, at), SETUP_SECTION, ...lines.slice(at)].join("\n");
  return { content: next, setupId, slugger };
}

/** The first sentence of an operation's Markdown description, as plain text for its card. */
function firstSentence(markdown: string | undefined): string | undefined {
  // The link pattern below is quadratic, and only the first 200 characters are kept.
  const paragraph = markdown
    ?.trim()
    .slice(0, 2000)
    .split(/\n\s*\n/)[0];
  if (!paragraph) return undefined;
  const text = paragraph
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  if (sentence.length <= 200) return sentence || undefined;
  const space = sentence.lastIndexOf(" ", 199);
  return `${sentence.slice(0, space > 0 ? space : 199)}…`;
}
