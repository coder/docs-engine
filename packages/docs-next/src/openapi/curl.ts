import { type JsonSchema, dereference, sample } from "@fumadocs/json-schema";
import { createMagicProxy, getRaw } from "@scalar/json-magic/magic-proxy";

type Json = Record<string, unknown>;

/** The reader's deployment URL and session token, read from their `coder` CLI login by the shell. */
export const DEPLOYMENT_URL = `$(coder whoami -o json | jq -r '.[0].url')`;
export const SESSION_TOKEN = `$(coder login token)`;

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const resolve = (node: unknown): Json | undefined => {
  const value = dereference(node);
  return isObject(value) ? value : undefined;
};

/** Text inside double quotes, where the shell would otherwise expand `$`, backticks and backslashes. */
const doubleQuoted = (text: string): string => `"${text.replace(/["$`\\]/g, "\\$&")}"`;

const singleQuoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

const placeholder = (name: string): string => `{${name}}`;

interface Parameter {
  name: string;
  in: string;
  required?: boolean;
}

function parametersOf(pathItem: Json, operation: Json): Parameter[] {
  const byKey = new Map<string, Parameter>();
  for (const list of [pathItem.parameters, operation.parameters]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const param = resolve(item);
      if (typeof param?.name !== "string" || typeof param.in !== "string") continue;
      byKey.set(`${param.in}:${param.name}`, {
        name: param.name,
        in: param.in,
        required: param.required === true,
      });
    }
  }
  return [...byKey.values()];
}

/** The auth headers of the first security alternative, preferring the session token; none when auth is optional. */
function authHeaders(document: Json, operation: Json): string[] {
  const requirements = (operation.security ?? document.security) as Json[] | undefined;
  if (!Array.isArray(requirements) || requirements.length === 0) return [];
  if (requirements.some((item) => isObject(item) && Object.keys(item).length === 0)) return [];
  const schemes = resolve(resolve(document.components)?.securitySchemes) ?? {};
  const header = (key: string): string | undefined => {
    const scheme = resolve(schemes[key]);
    if (scheme?.type === "apiKey" && scheme.in === "header" && typeof scheme.name === "string") {
      const value = scheme.name === "Coder-Session-Token" ? SESSION_TOKEN : placeholder(key);
      return `-H "${scheme.name}: ${value}"`;
    }
    if (scheme?.type === "http" && String(scheme.scheme).toLowerCase() === "bearer") {
      return `-H "Authorization: Bearer ${placeholder(key)}"`;
    }
    return undefined;
  };
  const chosen =
    requirements.find((item) =>
      Object.keys(item).some((key) => resolve(schemes[key])?.name === "Coder-Session-Token"),
    ) ?? requirements[0];
  return Object.keys(chosen ?? {})
    .map(header)
    .filter((line): line is string => line !== undefined);
}

const isJson = (mediaType: string): boolean =>
  /^application\/(?:[\w.+-]+\+)?json\b/.test(mediaType);

const isEmptyObject = (value: unknown): boolean =>
  isObject(value) && Object.keys(value).length === 0;

function jsonSample(schema: JsonSchema, method: string): unknown {
  const options = { skipReadOnly: method !== "get", skipWriteOnly: method === "get" };
  const required = sample(schema, { ...options, skipNonRequired: true });
  if (!isEmptyObject(required)) return required;
  // A body of only optional fields, such as a PATCH, shows its first few instead of {}.
  const full = sample(schema, options);
  return isObject(full) ? Object.fromEntries(Object.entries(full).slice(0, 3)) : full;
}

/** The body flags; `contentType` replaces the declared media type when the operation takes it as a header parameter. */
function bodyLines(operation: Json, method: string, contentType?: string): string[] {
  const body = resolve(operation.requestBody);
  const content = resolve(body?.content);
  if (!content) return [];
  const types = Object.keys(content);
  const type = types.find(isJson) ?? types[0];
  if (type === undefined) return [];
  const media = resolve(content[type]) ?? {};
  if (isJson(type)) {
    const examples = resolve(media.examples);
    const firstExample = examples ? resolve(Object.values(examples)[0]) : undefined;
    const value =
      media.example !== undefined
        ? getRaw(media.example)
        : firstExample?.value !== undefined
          ? getRaw(firstExample.value)
          : jsonSample((media.schema ?? {}) as JsonSchema, method);
    return [
      `-H "Content-Type: ${contentType ?? type}"`,
      `-d ${singleQuoted(JSON.stringify(value, null, 2))}`,
    ];
  }
  if (type === "multipart/form-data") {
    const schema = resolve(media.schema);
    const required = Array.isArray(schema?.required) ? (schema.required as string[]) : [];
    return required.map((name) => `-F ${doubleQuoted(`${name}=${placeholder(name)}`)}`);
  }
  return [`-H "Content-Type: ${contentType ?? type}"`, `--data-binary "@${placeholder("file")}"`];
}

/**
 * A curl command for one operation that takes the deployment URL and session
 * token from the reader's `coder` CLI login, so the token is never typed or
 * shown. Path and required query and header parameters stay `{name}`
 * placeholders for the reader to fill in; a JSON body is the schema's example,
 * or a sample of its required fields.
 */
export function curlCommand(bundled: Json, path: string, method: string): string {
  const document = createMagicProxy(bundled) as Json;
  const pathItem = resolve(resolve(document.paths)?.[path]);
  const operation = resolve(pathItem?.[method]);
  if (!pathItem || !operation) throw new Error(`no ${method} ${path} in the API document`);
  const params = parametersOf(pathItem, operation).filter((param) => param.required);
  const isContentType = (param: Parameter) =>
    param.in === "header" && param.name.toLowerCase() === "content-type";
  const contentTypeParam = params.find(isContentType);
  const query = params
    .filter((param) => param.in === "query")
    .map((param) => `${encodeURIComponent(param.name)}=${placeholder(param.name)}`)
    .join("&");
  const url = `${DEPLOYMENT_URL}${doubleQuoted(`${path}${query ? `?${query}` : ""}`).slice(1)}`;
  const lines = [
    `curl -X ${method.toUpperCase()} "${url}`,
    ...authHeaders(document, operation),
    ...params
      .filter((param) => param.in === "header" && !isContentType(param))
      .map((param) => `-H ${doubleQuoted(`${param.name}: ${placeholder(param.name)}`)}`),
    ...bodyLines(operation, method, contentTypeParam && placeholder(contentTypeParam.name)),
  ];
  return lines.join(" \\\n  ");
}

/** The document with the operation's curl command as its only code sample, leaving the input untouched. */
export function withCurlSample(bundled: Json, path: string, method: string): Json {
  const source = curlCommand(bundled, path, method);
  const paths = bundled.paths as Record<string, Json>;
  const pathItem = paths[path] as Json;
  return {
    ...bundled,
    paths: {
      ...paths,
      [path]: {
        ...pathItem,
        [method]: {
          ...(pathItem[method] as Json),
          "x-codeSamples": [{ id: "curl", lang: "bash", label: "cURL", source }],
        },
      },
    },
  };
}
