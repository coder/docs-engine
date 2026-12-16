import {
  API_REFERENCE_DIR,
  assertInDocumentRefs,
  collectRefs,
  DEPLOYMENT_URL_ENV,
  type DocFile,
  type DocSource,
  HTTP_METHODS,
  type HttpMethod,
  isObject,
  type JsonObject,
  type ManifestNode,
  type OpenApiLandingSection,
  type OpenApiOperationRef,
  type OpenApiPagesData,
  SESSION_TOKEN_ENV,
} from "@coder/docs-config";
import {
  buildDirRoutes,
  extractTitle,
  headingIds,
  mapMdPath,
  parseFrontmatter,
  safeHeadingId,
} from "@coder/docs-transforms";
import GithubSlugger, { slug as slugify } from "github-slugger";
import { validate } from "oas-validator";
import { convertObj } from "swagger2openapi";

/**
 * The REST API reference built from coder/coder's Swagger 2.0 document: the
 * data the page renderer reads, and what the conversion warned about.
 */
export interface OpenApiReference extends OpenApiPagesData {
  warnings: string[];
}

export interface ApplyOpenApiReferenceOptions {
  /** The docs-relative directory of the generated reference; defaults to `reference/api`. */
  dir?: string;
  /** The server URL template of the document, which an operation page shows with its path. */
  server?: { url: string; variables?: Record<string, { default: string; description?: string }> };
}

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

const cell = (markdown: string): string => markdown.replace(/\|/g, "\\|");

const frontmatter = (title: string, method?: string, deprecated = false): string =>
  `---\ntitle: ${JSON.stringify(title)}\n${method ? `_openapi:\n  method: ${method}\n${deprecated ? "  deprecated: true\n" : ""}` : ""}---\n\n`;

const SCHEMA_REF = "#/components/schemas/";

/** Each schema an operation reaches, with how many `$ref` hops away it is. */
function schemaDepths(roots: unknown, schemas: JsonObject): Map<string, number> {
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
const UNDECLARED_SCHEMES: Record<string, JsonObject> = {
  CoderProvisionerKey: { type: "apiKey", in: "header", name: "Coder-Provisioner-Daemon-Key" },
};

/** Converts Swagger 2.0 to OpenAPI 3, repairs the defects that make it invalid, and validates it. */
export async function convertSwagger(
  swagger: unknown,
): Promise<{ document: JsonObject; warnings: string[] }> {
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
  const components = document.components as JsonObject;
  if (!isObject(components.securitySchemes)) components.securitySchemes = {};
  const schemes = components.securitySchemes as JsonObject;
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
export async function assertConvertedDocument(spec: JsonObject): Promise<void> {
  assertInDocumentRefs(spec, "the converted OpenAPI document");
  const result = await validate(spec, {
    lint: false,
    prettify: false,
    warnOnly: true,
    resolve: false,
  });
  if (!result.valid) throw new Error("the converted OpenAPI document is not valid");
}

interface OperationPage {
  tag: string;
  method: HttpMethod;
  path: string;
  summary: string;
  /** The page's Markdown file, below the reference directory. */
  file: string;
  operation: JsonObject;
  item: JsonObject;
}

/** One page per documented operation, in document order, named by its tag and summary. */
function operationPages(document: JsonObject, dir: string): OperationPage[] {
  const paths = isObject(document.paths) ? document.paths : {};
  const sluggers = new Map<string, GithubSlugger>();
  const pages: OperationPage[] = [];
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
      let slugger = sluggers.get(tag);
      if (!slugger) sluggers.set(tag, (slugger = new GithubSlugger()));
      const summary =
        typeof operation.summary === "string"
          ? operation.summary
          : `${method.toUpperCase()} ${route}`;
      const slug = slugger.slug(summary);
      if (!slug) throw new Error(`summary ${JSON.stringify(summary)} ${UNNAMEABLE}`);
      pages.push({
        tag,
        method,
        path: route,
        summary,
        file: `${dir}/${tagSlug(tag)}/${slug}.md`,
        operation,
        item,
      });
    }
  }
  return pages;
}

/** An operation page's route and the operation it documents. */
export interface ApiReferenceRoute {
  route: string;
  method: HttpMethod;
  path: string;
}

/**
 * The route of every operation page `applyOpenApiReference` generates from a
 * Swagger document, in document order. Checkers outside the engine compare
 * their own derivation against this one.
 */
export async function apiReferenceRoutes(
  swagger: unknown,
  options: Pick<ApplyOpenApiReferenceOptions, "dir"> = {},
): Promise<ApiReferenceRoute[]> {
  const dir = options.dir ?? API_REFERENCE_DIR;
  const { document } = await convertSwagger(swagger);
  const pages = operationPages(document, dir);
  const generated = [
    `${dir}/index.md`,
    `${dir}/schemas.md`,
    ...[...new Set(pages.map((page) => page.tag))].map((tag) => `${dir}/${tagSlug(tag)}.md`),
  ];
  const dirRoutes = buildDirRoutes([...generated, ...pages.map((page) => page.file)]);
  const fileByRoute = new Map<string, string>();
  const claim = (file: string) => {
    const { route } = mapMdPath(file, dirRoutes);
    const other = fileByRoute.get(route);
    if (other !== undefined) throw new Error(`${file} and ${other} share the route ${route}`);
    fileByRoute.set(route, file);
    return route;
  };
  for (const file of generated) claim(file);
  return pages.map(({ file, method, path }) => ({ route: claim(file), method, path }));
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
  const dir = options.dir ?? API_REFERENCE_DIR;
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

  const components = isObject(document.components) ? document.components : {};
  const schemas = isObject(components.schemas) ? components.schemas : {};
  const tagInfo = new Map<string, string | undefined>();
  for (const tag of Array.isArray(document.tags) ? document.tags : []) {
    if (isObject(tag) && typeof tag.name === "string") {
      tagInfo.set(tag.name, typeof tag.description === "string" ? tag.description : undefined);
    }
  }

  interface Op {
    method: HttpMethod;
    path: string;
    summary: string;
    description?: string;
    deprecated: boolean;
    file: string;
    depths: Map<string, number>;
  }
  const byTag = new Map<string, { ops: Op[] }>();
  for (const page of operationPages(document, dir)) {
    const { operation } = page;
    let group = byTag.get(page.tag);
    if (!group) byTag.set(page.tag, (group = { ops: [] }));
    group.ops.push({
      method: page.method,
      path: page.path,
      summary: page.summary,
      description: typeof operation.description === "string" ? operation.description : undefined,
      deprecated: operation.deprecated === true,
      file: page.file,
      depths: schemaDepths([operation, page.item.parameters], schemas),
    });
  }

  for (const group of byTag.values()) {
    group.ops = [
      ...group.ops.filter((op) => !op.deprecated),
      ...group.ops.filter((op) => op.deprecated),
    ];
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
      put(op.file, `${frontmatter(op.summary, op.method, op.deprecated)}${lines.join("\n\n")}\n`);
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
        `| ${cell(codeSpan(name))} | [${linkText(best.summary)}](./${best.file.slice(dir.length + 1)}) |`,
      );
    } else {
      schemaRows.push(`| ${cell(codeSpan(name))} | Not used by a documented endpoint |`);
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
  const sections: OpenApiLandingSection[] = [];
  for (const child of children) {
    const tag = child.path === undefined ? undefined : tagByFile.get(child.path);
    const group = tag === undefined ? undefined : byTag.get(tag);
    if (tag === undefined || !group) continue;
    const tagText = plainParagraphs(tagInfo.get(tag));
    sections.push({
      title: tag,
      id: landing.slugger.slug(safeHeadingId(slugify(tag))),
      route: routeOf(tagFile(tag)),
      ...(tagText ? { description: tagText } : {}),
      operations: group.ops.map((op) => {
        const description = firstSentence(op.description);
        return {
          route: routeOf(op.file),
          title: op.summary,
          method: op.method,
          path: op.path,
          ...(op.deprecated ? { deprecated: true as const } : {}),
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

The code samples on each endpoint's page read your deployment URL and a session token from two environment variables, \`${DEPLOYMENT_URL_ENV}\` and \`${SESSION_TOKEN_ENV}\`, the same ones the Coder CLI reads.

If you are logged in with the Coder CLI v2.31.1 or later and have \`jq\` installed, set both from your login:

\`\`\`sh
export ${DEPLOYMENT_URL_ENV}="$(coder whoami -o json | jq -r '.[0].url')"
export ${SESSION_TOKEN_ENV}="$(coder login token)"
\`\`\`

For scripts and CI, create a long-lived token instead, with \`coder tokens create\` or under **Settings** > **Tokens** in the dashboard:

\`\`\`sh
coder tokens create --name ci --lifetime 30d
\`\`\`

Store the token in your secret store, and set the variables from it where the script runs:

\`\`\`sh
export ${DEPLOYMENT_URL_ENV}="https://coder.example.com"
export ${SESSION_TOKEN_ENV}="$(cat /run/secrets/coder-token)"
\`\`\`

Keep the token out of your shell history and out of committed files.
`;

/** The ids the page renders for a landing source's headings, by 0-based line; the sync drops the H1, so it takes none. */
function landingHeadingIds(content: string): Map<number, { depth: number; id: string }> {
  const { endLine } = parseFrontmatter(content);
  const { h1Line } = extractTitle(content, API_REFERENCE_DIR);
  const body = content
    .split("\n")
    .map((line, index) => (index === h1Line ? "" : line))
    .slice(endLine)
    .join("\n");
  return new Map(
    headingIds(body).map(({ line, depth, id }) => [line + endLine, { depth, id }] as const),
  );
}

/**
 * The landing page with the environment setup section before its first
 * section, and a slugger that has seen every id the rendered page will have,
 * so the setup and card section ids match the page's own.
 */
function withSetupSection(content: string): {
  content: string;
  setupId: string;
  slugger: GithubSlugger;
} {
  const at = [...landingHeadingIds(content)].find(([, heading]) => heading.depth === 2)?.[0];
  const lines = content.split("\n");
  const next =
    at === undefined
      ? `${content.trimEnd()}\n\n${SETUP_SECTION}`
      : [...lines.slice(0, at), SETUP_SECTION, ...lines.slice(at)].join("\n");
  const ids = landingHeadingIds(next);
  const setupId = ids.get(at ?? `${content.trimEnd()}\n`.split("\n").length)?.id;
  if (setupId === undefined) throw new Error("the landing page's setup heading has no id");
  const slugger = new GithubSlugger();
  for (const { id } of ids.values()) slugger.slug(id);
  return { content: next, setupId, slugger };
}

/** Inline Markdown as plain text: links and images by their text, without code or emphasis markers. */
const inlineMarkdownText = (markdown: string): string =>
  markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const MAX_MARKDOWN_CHARS = 2000;
const MAX_PARAGRAPHS = 20;

/** The first sentence of an operation's Markdown description, as plain text for its card. */
function firstSentence(markdown: string | undefined): string | undefined {
  // The link pattern below is quadratic, and only the first 200 characters are kept.
  const paragraph = markdown
    ?.trim()
    .slice(0, MAX_MARKDOWN_CHARS)
    .split(/\n\s*\n/)[0];
  if (!paragraph) return undefined;
  const text = inlineMarkdownText(paragraph);
  const sentence = /^.*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
  if (sentence.length <= 200) return sentence || undefined;
  const space = sentence.lastIndexOf(" ", 199);
  return `${sentence.slice(0, space > 0 ? space : 199)}…`;
}

/** Markdown as plain paragraphs separated by blank lines. */
function plainParagraphs(markdown: string | undefined): string | undefined {
  const text = markdown
    ?.split(/\n\s*\n/, MAX_PARAGRAPHS)
    .map((paragraph) => inlineMarkdownText(paragraph.slice(0, MAX_MARKDOWN_CHARS)))
    .filter(Boolean)
    .join("\n\n");
  return text || undefined;
}
