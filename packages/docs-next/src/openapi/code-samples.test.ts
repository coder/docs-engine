import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { SAMPLE_LINE_WIDTH, codeSamples, withCodeSamples } from "./code-samples.js";

const document = {
  openapi: "3.0.3",
  info: { title: "Coder API", version: "2.0" },
  paths: {
    "/api/v2/users/{user}": {
      get: {
        security: [{ CoderSessionToken: [] }],
        parameters: [
          { name: "user", in: "path", required: true, schema: { type: "string" } },
          { name: "q", in: "query", required: false, schema: { type: "string" } },
          { name: "limit", in: "query", required: true, schema: { type: "integer" } },
        ],
        responses: { "200": { description: "OK" } },
      },
    },
    "/api/v2/users": {
      post: {
        security: [{ CoderSessionToken: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": { schema: { $ref: "#/components/schemas/CreateUser" } },
          },
        },
        responses: { "201": { description: "Created" } },
      },
    },
    "/api/v2/buildinfo": {
      get: { responses: { "200": { description: "OK" } } },
    },
    "/scim/v2/Users": {
      get: { security: [{ Authorization: [] }], responses: { "200": { description: "OK" } } },
    },
  },
  components: {
    securitySchemes: {
      CoderSessionToken: { type: "apiKey", name: "Coder-Session-Token", in: "header" },
      Authorization: { type: "apiKey", name: "Authorization", in: "header" },
    },
    schemas: {
      CreateUser: {
        type: "object",
        required: ["email", "username"],
        properties: {
          email: { type: "string", format: "email" },
          username: { type: "string" },
          name: { type: "string" },
          note: { type: "string", default: "it's" },
        },
      },
    },
  },
};

const sample = (doc: Record<string, unknown>, path: string, method: string, id: string): string => {
  const found = codeSamples(doc, path, method).find((item) => item.id === id);
  if (!found) throw new Error(`no ${id} sample`);
  return found.source;
};

const ENV = { CODER_URL: "https://coder.test", CODER_SESSION_TOKEN: "s3cret" };

/** The arguments the shell passes to curl when it runs the sample. */
function curlArgs(source: string): string[] {
  const stub = `curl() { for arg; do printf '%s\\0' "$arg"; done; }\n`;
  const out = execFileSync("sh", ["-c", stub + source], {
    env: { ...process.env, ...ENV },
    encoding: "utf8",
  });
  return out.split("\0").slice(0, -1);
}

interface FetchCall {
  url: string;
  init: { method: string; headers?: Record<string, string>; body?: unknown };
}

/** The `fetch` call the JavaScript sample makes, with the environment set. */
async function fetchCall(source: string): Promise<FetchCall> {
  const calls: FetchCall[] = [];
  const fakeFetch = async (url: string, init: FetchCall["init"]) => {
    calls.push({ url, init });
    return { status: 200, text: async () => "" };
  };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction("fetch", "process", "console", source)(
    fakeFetch,
    { env: ENV },
    { log() {} },
  );
  assert.equal(calls.length, 1);
  return calls[0] as FetchCall;
}

const tricky = {
  ...document,
  paths: {
    "/api/v2/users": {
      post: {
        security: [{ CoderSessionToken: [] }],
        requestBody: {
          content: {
            "application/json": {
              example: { note: 'it\'s "q" `tick` $HOME ${x} \\ back\nline' },
            },
          },
        },
        responses: { "201": { description: "Created" } },
      },
    },
  },
};
const trickyNote = 'it\'s "q" `tick` $HOME ${x} \\ back\nline';

test("there is one sample per language, in tab order", () => {
  assert.deepEqual(
    codeSamples(document, "/api/v2/buildinfo", "get").map(({ id, lang, label }) => ({
      id,
      lang,
      label,
    })),
    [
      { id: "curl", lang: "bash", label: "cURL" },
      { id: "javascript", lang: "javascript", label: "JavaScript" },
      { id: "python", lang: "python", label: "Python" },
      { id: "go", lang: "go", label: "Go" },
    ],
  );
});

test("no sample logs in or exports anything: they read CODER_URL and CODER_SESSION_TOKEN", () => {
  for (const { source } of codeSamples(document, "/api/v2/users/{user}", "get")) {
    assert.doesNotMatch(source, /coder (login|whoami)|export /);
    assert.match(source, /CODER_URL/);
    assert.match(source, /CODER_SESSION_TOKEN/);
  }
});

test("curl: path params stay placeholders and only required query params are added", () => {
  assert.equal(
    sample(document, "/api/v2/users/{user}", "get", "curl"),
    [
      `curl -X GET \\`,
      `\t"$CODER_URL/api/v2/users/{user}?limit={limit}" \\`,
      `\t-H "Coder-Session-Token: $CODER_SESSION_TOKEN"`,
    ].join("\n"),
  );
});

test("curl: a JSON body is a sample of the schema's required fields", () => {
  assert.equal(
    sample(document, "/api/v2/users", "post", "curl"),
    [
      `curl -X POST \\`,
      `\t"$CODER_URL/api/v2/users" \\`,
      `\t-H "Coder-Session-Token: $CODER_SESSION_TOKEN" \\`,
      `\t-H "Content-Type: application/json" \\`,
      `\t-d '{`,
      `  "email": "user@example.com",`,
      `  "username": "string"`,
      `}'`,
    ].join("\n"),
  );
});

test("curl: an operation without security sends no token", () => {
  assert.equal(
    sample(document, "/api/v2/buildinfo", "get", "curl"),
    [`curl -X GET \\`, `\t"$CODER_URL/api/v2/buildinfo"`].join("\n"),
  );
});

test("curl: another auth scheme gets a placeholder, never the session token", () => {
  assert.equal(
    sample(document, "/scim/v2/Users", "get", "curl"),
    [
      `curl -X GET \\`,
      `\t"$CODER_URL/scim/v2/Users" \\`,
      `\t-H "Authorization: {Authorization}"`,
    ].join("\n"),
  );
});

test("curl: the shell passes the body, URL and token through exactly", () => {
  const args = curlArgs(sample(tricky, "/api/v2/users", "post", "curl"));
  assert.equal(args[2], "https://coder.test/api/v2/users");
  assert.ok(args.includes("Coder-Session-Token: s3cret"));
  assert.deepEqual(JSON.parse(args.at(-1) ?? ""), { note: trickyNote });
});

test("curl: a path with shell syntax in it reaches curl unexpanded", () => {
  const odd = {
    ...document,
    paths: { '/api/v2/$x/`y`/"z"': { get: { responses: { "200": { description: "OK" } } } } },
  };
  const args = curlArgs(sample(odd, '/api/v2/$x/`y`/"z"', "get", "curl"));
  assert.equal(args[2], 'https://coder.test/api/v2/$x/`y`/"z"');
});

test("curl: a body of only optional fields shows the first three instead of {}", () => {
  const optional = {
    ...document,
    paths: {
      "/api/v2/templates/{template}": {
        patch: {
          parameters: [{ name: "template", in: "path", required: true }],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    a: { type: "boolean" },
                    b: { type: "integer" },
                    c: { type: "string" },
                    d: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "OK" } },
        },
      },
    },
  };
  assert.match(
    sample(optional, "/api/v2/templates/{template}", "patch", "curl"),
    /-d '\{\n {2}"a": true,\n {2}"b": 0,\n {2}"c": "string"\n\}'$/,
  );
});

const upload = {
  ...document,
  paths: {
    "/api/v2/files": {
      post: {
        security: [{ CoderSessionToken: [] }],
        parameters: [{ name: "Content-Type", in: "header", required: true }],
        requestBody: {
          content: { "application/x-tar": { schema: { type: "string", format: "binary" } } },
        },
        responses: { "201": { description: "Created" } },
      },
    },
  },
};

test("curl: a Content-Type header parameter replaces the declared media type", () => {
  assert.equal(
    sample(upload, "/api/v2/files", "post", "curl"),
    [
      `curl -X POST \\`,
      `\t"$CODER_URL/api/v2/files" \\`,
      `\t-H "Coder-Session-Token: $CODER_SESSION_TOKEN" \\`,
      `\t-H "Content-Type: {Content-Type}" \\`,
      `\t--data-binary "@{file}"`,
    ].join("\n"),
  );
});

const form = {
  ...document,
  paths: {
    "/api/v2/form": {
      post: {
        requestBody: {
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["name"],
                properties: { name: { type: "string" }, other: { type: "string" } },
              },
            },
          },
        },
        responses: { "200": { description: "OK" } },
      },
    },
  },
};

test("curl: a multipart body sends its required fields as literal strings", () => {
  assert.equal(
    sample(form, "/api/v2/form", "post", "curl"),
    [`curl -X POST \\`, `\t"$CODER_URL/api/v2/form" \\`, `\t--form-string "name={name}"`].join(
      "\n",
    ),
  );
});

test("curl: a field name curl would split at its = is left out, so it can't name a local file", () => {
  const hostile = structuredClone(form);
  hostile.paths["/api/v2/form"].post.requestBody.content["multipart/form-data"].schema.required = [
    "name",
    "f=@/etc/passwd;x",
  ];
  const curl = sample(hostile, "/api/v2/form", "post", "curl");
  assert.equal(
    curl,
    [`curl -X POST \\`, `\t"$CODER_URL/api/v2/form" \\`, `\t--form-string "name={name}"`].join(
      "\n",
    ),
  );
});

test("a field name with an = is left out of all four samples, so they send the same fields", () => {
  const hostile = structuredClone(form);
  hostile.paths["/api/v2/form"].post.requestBody.content["multipart/form-data"].schema.required = [
    "name",
    "f=@/etc/passwd;x",
  ];
  for (const id of ["curl", "javascript", "python", "go"]) {
    const source = sample(hostile, "/api/v2/form", "post", id);
    assert.ok(source.includes("{name}"), `${id} sends name`);
    assert.ok(!source.includes("passwd"), `${id} leaves the = field out`);
  }
});

test("JavaScript: fetch with the URL and token from the environment", () => {
  assert.equal(
    sample(document, "/api/v2/users", "post", "javascript"),
    [
      `const { CODER_URL, CODER_SESSION_TOKEN } = process.env;`,
      "const url = `${CODER_URL}/api/v2/users`;",
      `const response = await fetch(url, {`,
      `  method: "POST",`,
      `  headers: {`,
      `    "Coder-Session-Token": CODER_SESSION_TOKEN,`,
      `    "Content-Type": "application/json",`,
      `  },`,
      `  body: JSON.stringify({`,
      `    email: "user@example.com",`,
      `    username: "string",`,
      `  }),`,
      `});`,
      `console.log(response.status, await response.text());`,
    ].join("\n"),
  );
});

test("JavaScript: no auth means no headers", () => {
  assert.equal(
    sample(document, "/api/v2/buildinfo", "get", "javascript"),
    [
      `const { CODER_URL } = process.env;`,
      "const url = `${CODER_URL}/api/v2/buildinfo`;",
      `const response = await fetch(url, {`,
      `  method: "GET",`,
      `});`,
      `console.log(response.status, await response.text());`,
    ].join("\n"),
  );
});

test("JavaScript: the sample runs and sends the body, URL and token exactly", async () => {
  const call = await fetchCall(sample(tricky, "/api/v2/users", "post", "javascript"));
  assert.equal(call.url, "https://coder.test/api/v2/users");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers?.["Coder-Session-Token"], "s3cret");
  assert.deepEqual(JSON.parse(String(call.init.body)), { note: trickyNote });
});

test("JavaScript: path and query placeholders and other auth schemes", async () => {
  const get = await fetchCall(sample(document, "/api/v2/users/{user}", "get", "javascript"));
  assert.equal(get.url, "https://coder.test/api/v2/users/{user}?limit={limit}");
  const scim = await fetchCall(sample(document, "/scim/v2/Users", "get", "javascript"));
  assert.deepEqual(scim.init.headers, { Authorization: "{Authorization}" });
});

test("JavaScript: a multipart body is FormData and a binary body is read from a file", async () => {
  const multipart = await fetchCall(sample(form, "/api/v2/form", "post", "javascript"));
  assert.ok(multipart.init.body instanceof FormData);
  assert.equal(multipart.init.body.get("name"), "{name}");
  assert.equal(multipart.init.headers, undefined);
  assert.match(sample(upload, "/api/v2/files", "post", "javascript"), /readFile\("\{file\}"\)/);
});

test("Python: requests with the URL and token from the environment", () => {
  assert.equal(
    sample(document, "/api/v2/users", "post", "python"),
    [
      `import os`,
      ``,
      `import requests`,
      ``,
      `url = os.environ["CODER_URL"] + "/api/v2/users"`,
      `token = os.environ["CODER_SESSION_TOKEN"]`,
      `response = requests.post(`,
      `    url,`,
      `    headers={`,
      `        "Coder-Session-Token": token,`,
      `    },`,
      `    json={`,
      `        "email": "user@example.com",`,
      `        "username": "string",`,
      `    },`,
      `)`,
      `print(response.status_code, response.text)`,
    ].join("\n"),
  );
});

test("Python: no auth and no body", () => {
  assert.equal(
    sample(document, "/api/v2/users/{user}", "get", "python").split("\n").slice(4).join("\n"),
    [
      `url = os.environ["CODER_URL"] + "/api/v2/users/{user}?limit={limit}"`,
      `token = os.environ["CODER_SESSION_TOKEN"]`,
      `response = requests.get(`,
      `    url,`,
      `    headers={`,
      `        "Coder-Session-Token": token,`,
      `    },`,
      `)`,
      `print(response.status_code, response.text)`,
    ].join("\n"),
  );
  assert.match(
    sample(document, "/api/v2/buildinfo", "get", "python"),
    /^url = os\.environ\["CODER_URL"\] \+ "\/api\/v2\/buildinfo"\nresponse = requests\.get\(\n {4}url,\n\)$/m,
  );
});

test("Python: a body is a Python literal with True, False, None and escaped strings", () => {
  const values = {
    ...document,
    paths: {
      "/api/v2/users": {
        post: {
          requestBody: {
            content: {
              "application/json": {
                example: {
                  a: true,
                  b: false,
                  c: null,
                  d: [1, "x"],
                  e: {},
                  f: [],
                  note: trickyNote,
                },
              },
            },
          },
          responses: { "201": { description: "Created" } },
        },
      },
    },
  };
  assert.match(
    sample(values, "/api/v2/users", "post", "python"),
    new RegExp(
      [
        `    json=\\{`,
        `        "a": True,`,
        `        "b": False,`,
        `        "c": None,`,
        `        "d": \\[`,
        `            1,`,
        `            "x",`,
        `        \\],`,
        `        "e": \\{\\},`,
        `        "f": \\[\\],`,
        `        "note": 'it\\\\'s "q" \`tick\` \\$HOME \\$\\{x\\} \\\\\\\\ back\\\\nline',`,
        `    \\},`,
      ].join("\n"),
    ),
  );
});

test("Go: net/http with the URL and token from the environment", () => {
  assert.equal(
    sample(document, "/api/v2/users", "post", "go"),
    [
      `package main`,
      ``,
      `import (`,
      `\t"fmt"`,
      `\t"io"`,
      `\t"net/http"`,
      `\t"os"`,
      `\t"strings"`,
      `)`,
      ``,
      `func main() {`,
      `\tbody := strings.NewReader(\`{`,
      `  "email": "user@example.com",`,
      `  "username": "string"`,
      `}\`)`,
      `\turl := os.Getenv("CODER_URL") + "/api/v2/users"`,
      `\ttoken := os.Getenv("CODER_SESSION_TOKEN")`,
      `\treq, err := http.NewRequest(http.MethodPost, url, body)`,
      `\tif err != nil {`,
      `\t\tpanic(err)`,
      `\t}`,
      `\treq.Header.Set("Coder-Session-Token", token)`,
      `\treq.Header.Set("Content-Type", "application/json")`,
      `\tresp, err := http.DefaultClient.Do(req)`,
      `\tif err != nil {`,
      `\t\tpanic(err)`,
      `\t}`,
      `\tdefer resp.Body.Close()`,
      `\tout, err := io.ReadAll(resp.Body)`,
      `\tif err != nil {`,
      `\t\tpanic(err)`,
      `\t}`,
      `\tfmt.Println(resp.Status, string(out))`,
      `}`,
    ].join("\n"),
  );
});

test("Go: no body is nil and leaves strings unimported; no auth sets no header", () => {
  const source = sample(document, "/api/v2/buildinfo", "get", "go");
  assert.match(
    source,
    /url := os\.Getenv\("CODER_URL"\) \+ "\/api\/v2\/buildinfo"\n\treq, err := http\.NewRequest\(http\.MethodGet, url, nil\)/,
  );
  assert.doesNotMatch(source, /"strings"|Header\.Set|token/);
});

test("Go: a body with a backtick is an interpreted string literal", () => {
  const source = sample(tricky, "/api/v2/users", "post", "go");
  const literal = JSON.stringify(JSON.stringify({ note: trickyNote }, null, 2));
  assert.ok(source.includes(`body := strings.NewReader(${literal})`));
  assert.ok(literal.startsWith(String.raw`"{\n  \"note\": \"it's \\\"q\\\" `));
});

test("Go: a lone surrogate stays a JSON escape, never a Go \\u escape Go would reject", () => {
  const lone = structuredClone(tricky);
  lone.paths["/api/v2/users"].post.requestBody.content["application/json"].example.note = "\ud800`";
  assert.ok(sample(lone, "/api/v2/users", "post", "go").includes(String.raw`\"\\ud800`));
});

test("the samples become the operation's only code samples without changing the input", () => {
  const before = JSON.stringify(document);
  const out = withCodeSamples(document, "/api/v2/buildinfo", "get");
  assert.equal(JSON.stringify(document), before);
  const samples = JSON.parse(JSON.stringify(out)).paths["/api/v2/buildinfo"].get["x-codeSamples"];
  assert.deepEqual(samples, codeSamples(document, "/api/v2/buildinfo", "get"));
});

const longPath = "/api/v2/organizations/{organization}/members/{user}/workspaces";
const long = {
  ...document,
  paths: {
    ...document.paths,
    [longPath]: {
      post: {
        security: [{ CoderSessionToken: [] }],
        parameters: [
          { name: "organization", in: "path", required: true },
          { name: "user", in: "path", required: true },
        ],
        requestBody: {
          content: {
            "application/json": { example: { template_id: "string", name: "string" } },
          },
        },
        responses: { "201": { description: "Created" } },
      },
    },
  },
};

// Prettier's 80, Black's 88, and the 64 columns the shell and Go samples aim for.
const WIDTH_BY_LABEL: Record<string, number> = { cURL: 64, JavaScript: 80, Python: 88, Go: 64 };
// What each language puts around a URL line of its own: indent, quotes, `$CODER_URL`, `const url =`.
const URL_LINE_WRAPPER: Record<string, number> = { cURL: 18, JavaScript: 27, Python: 8, Go: 10 };

test("sample lines stay within each language's width, except a URL line whose path is too long to break", () => {
  const operations: [string, string][] = [
    ["/api/v2/users/{user}", "get"],
    ["/api/v2/users", "post"],
    ["/api/v2/buildinfo", "get"],
    ["/scim/v2/Users", "get"],
    [longPath, "post"],
  ];
  for (const [path, method] of operations) {
    for (const { label, source } of codeSamples(long, path, method)) {
      const limit = WIDTH_BY_LABEL[label] ?? 0;
      const wrapper = URL_LINE_WRAPPER[label] ?? 0;
      for (const line of source.split("\n")) {
        const width = line.replace(/\t/g, "    ").length;
        const urlLineOnly = line.includes(path) && width - path.length <= wrapper;
        if (urlLineOnly && path.length + wrapper > limit) continue;
        assert.ok(width <= limit, `${label} ${method} ${path}: ${width} > ${limit}: ${line}`);
      }
    }
  }
});

test("the samples' widths are the formatters' own", () => {
  assert.deepEqual(SAMPLE_LINE_WIDTH, { curl: 64, javascript: 80, python: 88, go: 64 });
});

test("a long URL is split where each language's formatter splits it", async () => {
  const [shell, js, python, go] = codeSamples(long, longPath, "post").map((s) => s.source);
  assert.ok(shell?.includes(` -X POST \\\n\t"$CODER_URL${longPath}" \\`));
  // Prettier never breaks a template literal.
  assert.ok(js?.includes(`const url = \`\${CODER_URL}${longPath}\`;`));
  assert.ok(python?.includes(`url = (\n    os.environ["CODER_URL"]\n    + "${longPath}"\n)`));
  assert.ok(go?.includes(`\turl := os.Getenv("CODER_URL") +\n\t\t"${longPath}"`));
  const call = await fetchCall(js ?? "");
  assert.equal(call.url, `https://coder.test${longPath}`);
});

test("Python: a URL that fits Black's 88 columns inside parentheses stays on one line there", () => {
  const path = "/api/v2/workspaceagents/{workspaceagent}/listening-ports";
  const doc = {
    ...document,
    paths: { [path]: { get: { responses: { "200": { description: "OK" } } } } },
  };
  assert.ok(
    sample(doc, path, "get", "python").includes(
      `url = (\n    os.environ["CODER_URL"] + "${path}"\n)`,
    ),
  );
});

const bodyOf = (example: unknown) => ({
  ...document,
  paths: {
    "/api/v2/users": {
      post: {
        requestBody: { content: { "application/json": { example } } },
        responses: { "201": { description: "Created" } },
      },
    },
  },
});

test("JavaScript: the body is the literal Prettier prints, with keys unquoted where they can be", () => {
  const source = sample(
    bodyOf({
      "a-b": 1,
      list: ["x", "y"],
      objs: [{ id: "string", type: "*" }],
      quoted: 'it\'s "q"',
      plain: "it's",
      e: {},
      f: [],
    }),
    "/api/v2/users",
    "post",
    "javascript",
  );
  assert.ok(
    source.includes(
      [
        `  body: JSON.stringify({`,
        `    "a-b": 1,`,
        `    list: ["x", "y"],`,
        `    objs: [`,
        `      {`,
        `        id: "string",`,
        `        type: "*",`,
        `      },`,
        `    ],`,
        `    quoted: 'it\\'s "q"',`,
        `    plain: "it's",`,
        `    e: {},`,
        `    f: [],`,
        `  }),`,
      ].join("\n"),
    ),
    source,
  );
});

test("JavaScript: an array too long for one line puts one value per line", () => {
  const items = Array.from({ length: 8 }, (_, index) => `value-number-${index}`);
  const source = sample(bodyOf({ items }), "/api/v2/users", "post", "javascript");
  assert.ok(source.includes(`    items: [\n      "value-number-0",\n`), source);
  assert.ok(source.includes(`      "value-number-7",\n    ],`), source);
});

test("Python: a string takes single quotes only when that needs fewer escapes, as Black does", () => {
  const source = sample(
    bodyOf({ a: 'it\'s "q"', b: "it's", c: 'say "hi"' }),
    "/api/v2/users",
    "post",
    "python",
  );
  assert.ok(source.includes(`        "a": 'it\\'s "q"',`), source);
  assert.ok(source.includes(`        "b": "it's",`), source);
  assert.ok(source.includes(`        "c": 'say "hi"',`), source);
});

test("JavaScript: a path with template-literal syntax in it reaches fetch as written", async () => {
  const odd = {
    ...document,
    paths: { "/api/v2/`a`/${b}/\\c": { get: { responses: { "200": { description: "OK" } } } } },
  };
  const call = await fetchCall(sample(odd, "/api/v2/`a`/${b}/\\c", "get", "javascript"));
  assert.equal(call.url, "https://coder.test/api/v2/`a`/${b}/\\c");
});
