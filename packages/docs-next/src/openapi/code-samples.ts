import { type JsonSchema, dereference, sample } from "@fumadocs/json-schema";
import { createMagicProxy, getRaw } from "@scalar/json-magic/magic-proxy";

type Json = Record<string, unknown>;

/** The environment variables every sample reads, named as the `coder` CLI reads them. */
export const DEPLOYMENT_URL_ENV = "CODER_URL";
export const SESSION_TOKEN_ENV = "CODER_SESSION_TOKEN";

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const resolve = (node: unknown): Json | undefined => {
  const value = dereference(node);
  return isObject(value) ? value : undefined;
};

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

/** A header whose value is either literal text or the session token from the environment. */
type Header = { name: string; value: string } | { name: string; token: true };

type Body =
  | { kind: "json"; contentType: string; value: unknown }
  | { kind: "form"; fields: string[] }
  | { kind: "binary"; contentType: string };

/** One operation's example request, which each language writes out in its own syntax. */
export interface ExampleRequest {
  method: string;
  /** The path and required query string, with `{name}` placeholders, appended to the deployment URL. */
  url: string;
  headers: Header[];
  body?: Body;
}

/** The auth headers of the first security alternative, preferring the session token; none when auth is optional. */
function authHeaders(document: Json, operation: Json): Header[] {
  const requirements = (operation.security ?? document.security) as Json[] | undefined;
  if (!Array.isArray(requirements) || requirements.length === 0) return [];
  if (requirements.some((item) => isObject(item) && Object.keys(item).length === 0)) return [];
  const schemes = resolve(resolve(document.components)?.securitySchemes) ?? {};
  const header = (key: string): Header | undefined => {
    const scheme = resolve(schemes[key]);
    if (scheme?.type === "apiKey" && scheme.in === "header" && typeof scheme.name === "string") {
      return scheme.name === "Coder-Session-Token"
        ? { name: scheme.name, token: true }
        : { name: scheme.name, value: placeholder(key) };
    }
    if (scheme?.type === "http" && String(scheme.scheme).toLowerCase() === "bearer") {
      return { name: "Authorization", value: `Bearer ${placeholder(key)}` };
    }
    return undefined;
  };
  const chosen =
    requirements.find((item) =>
      Object.keys(item).some((key) => resolve(schemes[key])?.name === "Coder-Session-Token"),
    ) ?? requirements[0];
  return Object.keys(chosen ?? {})
    .map(header)
    .filter((item): item is Header => item !== undefined);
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

/** `contentType` replaces the declared media type when the operation takes it as a header parameter. */
function bodyOf(operation: Json, method: string, contentType?: string): Body | undefined {
  const body = resolve(operation.requestBody);
  const content = resolve(body?.content);
  if (!content) return undefined;
  const types = Object.keys(content);
  const type = types.find(isJson) ?? types[0];
  if (type === undefined) return undefined;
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
    return { kind: "json", contentType: contentType ?? type, value };
  }
  if (type === "multipart/form-data") {
    const schema = resolve(media.schema);
    const required = Array.isArray(schema?.required) ? (schema.required as string[]) : [];
    return { kind: "form", fields: required };
  }
  return { kind: "binary", contentType: contentType ?? type };
}

/**
 * The example request for one operation. Path and required query and header
 * parameters stay `{name}` placeholders for the reader to fill in; a JSON body
 * is the schema's example, or a sample of its required fields.
 */
export function exampleRequest(bundled: Json, path: string, method: string): ExampleRequest {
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
  const body = bodyOf(operation, method, contentTypeParam && placeholder(contentTypeParam.name));
  const headers: Header[] = [
    ...authHeaders(document, operation),
    ...params
      .filter((param) => param.in === "header" && !isContentType(param))
      .map((param) => ({ name: param.name, value: placeholder(param.name) })),
  ];
  if (body && body.kind !== "form") headers.push({ name: "Content-Type", value: body.contentType });
  return {
    method: method.toUpperCase(),
    url: `${path}${query ? `?${query}` : ""}`,
    headers,
    ...(body ? { body } : {}),
  };
}

const jsonText = (value: unknown, indent = 2): string => JSON.stringify(value, null, indent);

/** Text inside double quotes, where the shell would otherwise expand `$`, backticks and backslashes. */
const shellDoubleQuoted = (text: string): string => `"${text.replace(/["$`\\]/g, "\\$&")}"`;

const shellSingleQuoted = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;

export function curlSample(request: ExampleRequest): string {
  const { body } = request;
  const lines = [
    `curl -X ${request.method}`,
    `"$${DEPLOYMENT_URL_ENV}${shellDoubleQuoted(request.url).slice(1)}`,
    ...request.headers.map((header) =>
      "token" in header
        ? `-H "${header.name}: $${SESSION_TOKEN_ENV}"`
        : `-H ${shellDoubleQuoted(`${header.name}: ${header.value}`)}`,
    ),
  ];
  if (body?.kind === "json") lines.push(`-d ${shellSingleQuoted(jsonText(body.value))}`);
  if (body?.kind === "form") {
    // curl splits a field at its first =, so such a name can't be written.
    for (const name of body.fields.filter((field) => !field.includes("=")))
      lines.push(`--form-string ${shellDoubleQuoted(`${name}=${placeholder(name)}`)}`);
  }
  if (body?.kind === "binary")
    lines.push(`--data-binary ${shellDoubleQuoted("@".concat(placeholder("file")))}`);
  // shfmt indents a continued line with a tab.
  return lines.join(" \\\n\t");
}

/**
 * The width each sample's lines are broken to: the formatter's own line width
 * where it has one (Prettier 80, Black and ruff 88), and the column width the
 * samples aim for in shell and Go, whose formatters have none. A path too long
 * to break can exceed it.
 */
export const SAMPLE_LINE_WIDTH = { curl: 64, javascript: 80, python: 88, go: 64 } as const;

const width = (line: string): number => line.replace(/\t/g, "    ").length;

/** The one-line form of a statement when it fits the width, else its broken form. */
const fitOrBreak = (limit: number, oneLine: string[], broken: string[]): string[] =>
  oneLine.every((line) => width(line) <= limit) ? oneLine : broken;

/** A JavaScript string literal as Prettier writes it: double quotes unless the text holds more of them than single quotes. */
function jsString(text: string): string {
  const doubles = text.split('"').length - 1;
  const singles = text.split("'").length - 1;
  const inner = JSON.stringify(text).slice(1, -1);
  if (doubles <= singles) return `"${inner}"`;
  return `'${inner.replace(/\\(.)|(')/gs, (match, escaped?: string) =>
    escaped === undefined ? "\\'" : escaped === '"' ? '"' : match,
  )}'`;
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

const isEmptyCollection = (value: unknown): boolean =>
  (Array.isArray(value) && value.length === 0) || isEmptyObject(value);

/**
 * A JSON value as the JavaScript literal Prettier prints with its defaults: an
 * object keeps one property per line and drops the quotes a key doesn't need,
 * and an array of plain values goes on one line when it fits the 80 columns.
 * `before` and `after` are the text on the value's first and last lines.
 */
function jsLiteral(value: unknown, indent: string, before: number, after: number): string {
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const flat =
      value.every((item) => !isObject(item) && !Array.isArray(item)) ||
      value.every((item) => isEmptyCollection(item) || (!isObject(item) && !Array.isArray(item)));
    if (flat) {
      const oneLine = `[${value.map((item) => jsLiteral(item, inner, 0, 0)).join(", ")}]`;
      if (before + oneLine.length + after <= SAMPLE_LINE_WIDTH.javascript) return oneLine;
    }
    const items = value.map((item) => `${inner}${jsLiteral(item, inner, inner.length, 1)},`);
    return `[\n${items.join("\n")}\n${indent}]`;
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    const items = entries.map(([key, item]) => {
      const name = IDENTIFIER.test(key) ? key : jsString(key);
      const head = `${inner}${name}: `;
      return `${head}${jsLiteral(item, inner, head.length, 1)},`;
    });
    return `{\n${items.join("\n")}\n${indent}}`;
  }
  if (typeof value === "string") return jsString(value);
  return JSON.stringify(value) ?? "null";
}

/** A Python string literal as Black writes it: double quotes, unless single quotes need fewer escapes. */
function pythonString(text: string): string {
  const inner = JSON.stringify(text).slice(1, -1);
  const single = inner.replace(/\\(.)|(')/gs, (match, escaped?: string) =>
    escaped === undefined ? "\\'" : escaped === '"' ? '"' : match,
  );
  const escapes = (body: string) => body.split("\\").length - 1;
  return escapes(single) < escapes(inner) ? `'${single}'` : `"${inner}"`;
}

/** Text inside a JavaScript template literal, where a backtick, a backslash or `${` would end or change it. */
const templateText = (text: string): string => text.replace(/[\\`]|\$\{/g, "\\$&");

export function javascriptSample(request: ExampleRequest): string {
  const { body } = request;
  const lines: string[] = [];
  if (body?.kind === "binary") lines.push(`import { readFile } from "node:fs/promises";`, ``);
  if (body?.kind === "form") {
    lines.push(`const form = new FormData();`);
    for (const name of body.fields) {
      lines.push(`form.append(${jsString(name)}, ${jsString(placeholder(name))});`);
    }
    lines.push(``);
  }
  const usesToken = request.headers.some((header) => "token" in header);
  const env = usesToken ? `${DEPLOYMENT_URL_ENV}, ${SESSION_TOKEN_ENV}` : DEPLOYMENT_URL_ENV;
  const url = `\`\${${DEPLOYMENT_URL_ENV}}${templateText(request.url)}\`;`;
  lines.push(
    `const { ${env} } = process.env;`,
    // Prettier never breaks a template literal, however long.
    `const url = ${url}`,
    `const response = await fetch(url, {`,
    `  method: ${jsString(request.method)},`,
  );
  if (request.headers.length > 0) {
    lines.push(`  headers: {`);
    for (const header of request.headers) {
      const value = "token" in header ? SESSION_TOKEN_ENV : jsString(header.value);
      const key = IDENTIFIER.test(header.name) ? header.name : jsString(header.name);
      lines.push(`    ${key}: ${value},`);
    }
    lines.push(`  },`);
  }
  if (body?.kind === "json") {
    const head = "  body: JSON.stringify(";
    lines.push(`${head}${jsLiteral(body.value, "  ", head.length, 2)}),`);
  }
  if (body?.kind === "form") lines.push(`  body: form,`);
  if (body?.kind === "binary") {
    lines.push(`  body: await readFile(${jsString(placeholder("file"))}),`);
  }
  lines.push(`});`, `console.log(response.status, await response.text());`);
  return lines.join("\n");
}

/** A JSON value as a Python literal; a JSON string literal is also a valid Python one. */
function pythonLiteral(value: unknown, indent: string): string {
  const inner = `${indent}    `;
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[\n${value.map((item) => `${inner}${pythonLiteral(item, inner)},`).join("\n")}\n${indent}]`;
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return "{}";
    return `{\n${entries.map(([key, item]) => `${inner}${pythonString(key)}: ${pythonLiteral(item, inner)},`).join("\n")}\n${indent}}`;
  }
  if (typeof value === "string") return pythonString(value);
  return JSON.stringify(value);
}

const PYTHON_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

export function pythonSample(request: ExampleRequest): string {
  const { body } = request;
  const call = PYTHON_METHODS.has(request.method)
    ? `requests.${request.method.toLowerCase()}(`
    : `requests.request(\n    ${pythonString(request.method)},`;
  const lines = [
    `import os`,
    ``,
    `import requests`,
    ``,
    ...fitOrBreak(
      SAMPLE_LINE_WIDTH.python,
      [`url = os.environ["${DEPLOYMENT_URL_ENV}"] + ${pythonString(request.url)}`],
      fitOrBreak(
        SAMPLE_LINE_WIDTH.python,
        [`url = (`, `    os.environ["${DEPLOYMENT_URL_ENV}"] + ${pythonString(request.url)}`, `)`],
        [
          `url = (`,
          `    os.environ["${DEPLOYMENT_URL_ENV}"]`,
          `    + ${pythonString(request.url)}`,
          `)`,
        ],
      ),
    ),
    ...(request.headers.some((header) => "token" in header)
      ? [`token = os.environ["${SESSION_TOKEN_ENV}"]`]
      : []),
    `response = ${call}`,
    `    url,`,
  ];
  // requests sets this one itself for `json=`.
  const headers = request.headers.filter(
    (header) =>
      !(body?.kind === "json" && "value" in header && header.value === "application/json"),
  );
  if (headers.length > 0) {
    lines.push(`    headers={`);
    for (const header of headers) {
      const value = "token" in header ? "token" : pythonString(header.value);
      lines.push(`        ${pythonString(header.name)}: ${value},`);
    }
    lines.push(`    },`);
  }
  if (body?.kind === "json") lines.push(`    json=${pythonLiteral(body.value, "    ")},`);
  if (body?.kind === "form") {
    lines.push(`    files={`);
    for (const name of body.fields) {
      lines.push(`        ${pythonString(name)}: (None, ${pythonString(placeholder(name))}),`);
    }
    lines.push(`    },`);
  }
  if (body?.kind === "binary") {
    lines.push(`    data=open(${pythonString(placeholder("file"))}, "rb"),`);
  }
  lines.push(`)`, `print(response.status_code, response.text)`);
  return lines.join("\n");
}

const GO_METHODS: Record<string, string> = {
  GET: "http.MethodGet",
  POST: "http.MethodPost",
  PUT: "http.MethodPut",
  PATCH: "http.MethodPatch",
  DELETE: "http.MethodDelete",
  HEAD: "http.MethodHead",
  OPTIONS: "http.MethodOptions",
};

/** A Go string literal for JSON text: raw when it can be, else interpreted, whose escapes JSON's match. */
const goString = (json: string): string =>
  json.includes("`") ? JSON.stringify(json) : `\`${json}\``;

const goCheck = [`\tif err != nil {`, `\t\tpanic(err)`, `\t}`];

export function goSample(request: ExampleRequest): string {
  const { body } = request;
  const imports = new Set(["fmt", "io", "net/http", "os"]);
  const setup: string[] = [];
  let reader = "nil";
  if (body?.kind === "json") {
    imports.add("strings");
    setup.push(`\tbody := strings.NewReader(${goString(jsonText(body.value))})`);
    reader = "body";
  }
  if (body?.kind === "form") {
    imports.add("bytes");
    imports.add("mime/multipart");
    setup.push(`\tvar body bytes.Buffer`, `\tform := multipart.NewWriter(&body)`);
    for (const name of body.fields) {
      setup.push(
        `\tif err := form.WriteField(${JSON.stringify(name)}, ${JSON.stringify(placeholder(name))}); err != nil {`,
        `\t\tpanic(err)`,
        `\t}`,
      );
    }
    setup.push(`\tif err := form.Close(); err != nil {`, `\t\tpanic(err)`, `\t}`);
    reader = "&body";
  }
  if (body?.kind === "binary") {
    setup.push(`\tbody, err := os.Open(${JSON.stringify(placeholder("file"))})`, ...goCheck);
    setup.push(`\tdefer body.Close()`);
    reader = "body";
  }
  const method = GO_METHODS[request.method] ?? JSON.stringify(request.method);
  const headers = request.headers.map((header) =>
    "token" in header
      ? `\treq.Header.Set(${JSON.stringify(header.name)}, token)`
      : `\treq.Header.Set(${JSON.stringify(header.name)}, ${JSON.stringify(header.value)})`,
  );
  const token = request.headers.some((header) => "token" in header)
    ? [`\ttoken := os.Getenv("${SESSION_TOKEN_ENV}")`]
    : [];
  if (body?.kind === "form")
    headers.push(`\treq.Header.Set("Content-Type", form.FormDataContentType())`);
  return [
    `package main`,
    ``,
    `import (`,
    ...[...imports].sort().map((name) => `\t"${name}"`),
    `)`,
    ``,
    `func main() {`,
    ...setup,
    ...fitOrBreak(
      SAMPLE_LINE_WIDTH.go,
      [`\turl := os.Getenv("${DEPLOYMENT_URL_ENV}") + ${JSON.stringify(request.url)}`],
      [`\turl := os.Getenv("${DEPLOYMENT_URL_ENV}") +`, `\t\t${JSON.stringify(request.url)}`],
    ),
    ...token,
    `\treq, err := http.NewRequest(${method}, url, ${reader})`,
    ...goCheck,
    ...headers,
    `\tresp, err := http.DefaultClient.Do(req)`,
    ...goCheck,
    `\tdefer resp.Body.Close()`,
    `\tout, err := io.ReadAll(resp.Body)`,
    ...goCheck,
    `\tfmt.Println(resp.Status, string(out))`,
    `}`,
  ].join("\n");
}

export interface CodeSample {
  id: string;
  lang: string;
  label: string;
  source: string;
}

/** The operation's example request in each language the reference shows, in tab order. */
export function codeSamples(bundled: Json, path: string, method: string): CodeSample[] {
  const request = exampleRequest(bundled, path, method);
  return [
    { id: "curl", lang: "bash", label: "cURL", source: curlSample(request) },
    {
      id: "javascript",
      lang: "javascript",
      label: "JavaScript",
      source: javascriptSample(request),
    },
    { id: "python", lang: "python", label: "Python", source: pythonSample(request) },
    { id: "go", lang: "go", label: "Go", source: goSample(request) },
  ];
}

/** The document with the operation's code samples as its only ones, leaving the input untouched. */
export function withCodeSamples(bundled: Json, path: string, method: string): Json {
  const samples = codeSamples(bundled, path, method);
  const paths = bundled.paths as Record<string, Json>;
  const pathItem = paths[path] as Json;
  return {
    ...bundled,
    paths: {
      ...paths,
      [path]: {
        ...pathItem,
        [method]: { ...(pathItem[method] as Json), "x-codeSamples": samples },
      },
    },
  };
}
