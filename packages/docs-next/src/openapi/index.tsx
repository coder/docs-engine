import {
  assertInDocumentRefs,
  collectRefs,
  type HttpMethod,
  isObject,
  type JsonObject,
  type OpenApiPagesData,
} from "@coder/docs-config";
import type { Document } from "fumadocs-openapi";
import { createOpenAPI } from "fumadocs-openapi/server";
import type { RenderBody } from "../types.js";
import { AnchorRedirect } from "./anchor-redirect.js";
import { ApiPage } from "./api-page-lazy.js";
import { withCodeSamples } from "./code-samples.js";
import { ApiLanding, OperationCards } from "./landing.js";
import { SetupHrefProvider } from "./samples-note.js";
import { SchemaTables } from "./schemas.js";

const unescapePointer = (segment: string): string =>
  segment.replace(/~1/g, "/").replace(/~0/g, "~");

/**
 * The document cut down to one operation and the components it reaches, so a
 * page's props carry only what that page renders, not the whole API.
 */
export function pruneDocument(document: JsonObject, path: string, method: HttpMethod): JsonObject {
  const paths = document.paths as Record<string, JsonObject>;
  const item = paths[path];
  if (!item || !isObject(item[method])) throw new Error(`no ${method} ${path} in the API document`);
  const components = (document.components ?? {}) as Record<string, JsonObject>;
  const kept: Record<string, JsonObject> = { securitySchemes: components.securitySchemes ?? {} };
  const pathItem: JsonObject = { [method]: item[method] };
  if (item.parameters) pathItem.parameters = item.parameters;
  const seen = new Set<string>();
  let frontier = new Set<string>();
  collectRefs(pathItem, frontier);
  while (frontier.size > 0) {
    const next = new Set<string>();
    for (const ref of frontier) {
      if (seen.has(ref) || !ref.startsWith("#/components/")) continue;
      seen.add(ref);
      const [kind, name] = ref.slice("#/components/".length).split("/").map(unescapePointer) as [
        string,
        string,
      ];
      const value = components[kind]?.[name];
      if (value === undefined) continue;
      (kept[kind] ??= {})[name] = value;
      collectRefs(value, next);
    }
    frontier = next;
  }
  const info = (document.info ?? {}) as JsonObject;
  return {
    openapi: document.openapi,
    info: { title: info.title, version: info.version },
    servers: document.servers,
    ...(document.security ? { security: document.security } : {}),
    paths: { [path]: pathItem },
    components: kept,
  };
}

/**
 * The page-body hook that renders a version's REST API reference: each
 * operation page through fumadocs-openapi, and the old anchor redirect on the
 * tag and schemas pages. `load` returns a version's data, or `undefined` for
 * a version that keeps its Markdown reference.
 */
export function createOpenApiRenderBody(
  load: (versionId: string | undefined) => Promise<OpenApiPagesData | undefined>,
): RenderBody {
  const bundled = new Map<string | undefined, Promise<JsonObject>>();
  const bundle = (versionId: string | undefined, document: JsonObject): Promise<JsonObject> => {
    let cached = bundled.get(versionId);
    if (!cached) {
      // The bundler fetches or reads any other reference, so only in-document ones may reach it.
      assertInDocumentRefs(document, "the API document");
      const server = createOpenAPI({ input: { coder: () => document as Document } });
      cached = server.getSchema("coder").then((schema) => schema.bundled as JsonObject);
      bundled.set(versionId, cached);
    }
    return cached;
  };

  return async ({ versionId, slugs, hrefFor }) => {
    const data = await load(versionId);
    if (!data) return undefined;
    const route = slugs.join("/");
    const { landing } = data;
    if (route === landing.route) {
      return {
        after: <ApiLanding sections={landing.sections} hrefFor={hrefFor} />,
        toc: landing.sections.map((section) => ({
          title: section.title,
          url: `#${section.id}`,
          depth: 2,
        })),
      };
    }
    const operation = data.operations[route];
    if (operation) {
      const landingHref = hrefFor(landing.route);
      const document = withCodeSamples(
        pruneDocument(await bundle(versionId, data.document), operation.path, operation.method),
        operation.path,
        operation.method,
      );
      return {
        full: true,
        replace: (
          <div className="coder-api-page">
            <SetupHrefProvider href={landingHref && `${landingHref}#${landing.setupId}`}>
              <ApiPage
                document="coder"
                showTitle={false}
                showDescription
                operations={[{ path: operation.path, method: operation.method }]}
                payload={{ bundled: document as Document }}
              />
            </SetupHrefProvider>
          </div>
        ),
      };
    }
    const anchors = data.anchors[route];
    const tag = landing.sections.find((section) => section.route === route);
    if (!anchors && !tag) return undefined;
    const targets: Record<string, string> = {};
    for (const [anchor, target] of Object.entries(anchors ?? {})) {
      const href = hrefFor(target);
      if (href) targets[anchor] = href;
    }
    const redirect = <AnchorRedirect targets={targets} />;
    if (tag) {
      return {
        replace: (
          <>
            {tag.description?.split("\n\n").map((paragraph, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- paragraphs can repeat and the list is static.
              <p key={index}>{paragraph}</p>
            ))}
            <h2 className="sr-only">Endpoints</h2>
            <OperationCards operations={tag.operations} hrefFor={hrefFor} />
          </>
        ),
        after: redirect,
      };
    }
    if (route !== data.schemas.route) return { after: redirect };
    return {
      replace: (
        <>
          <p>
            Each endpoint&apos;s page documents the request and response schemas it uses. These
            tables name, for each schema, the endpoint page that shows it most directly.
          </p>
          <SchemaTables rows={data.schemas.rows} hrefFor={hrefFor} />
        </>
      ),
      after: redirect,
    };
  };
}

export { createOpenApiDataLoader } from "./data.js";
export { collapseFoldersUnder } from "./tree.js";
