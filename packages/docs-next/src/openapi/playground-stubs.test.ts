import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { init, parse } from "es-module-lexer";
import {
  OPENAPI_PLAYGROUND_MARKERS,
  OPENAPI_PLAYGROUND_MODULE,
  OPENAPI_PLAYGROUND_STUBBED,
  playgroundStub,
} from "./playground-stubs.js";

const dist = path.dirname(
  path.dirname(fileURLToPath(import.meta.resolve("fumadocs-openapi/ui/base"))),
);
const read = (rel: string) => readFileSync(path.join(dist, rel), "utf8");
const markersIn = (source: string) => OPENAPI_PLAYGROUND_MARKERS.filter((m) => source.includes(m));

// The fumadocs-openapi modules the engine imports, as package.json's exports map them.
const ENTRIES = [
  "index.js",
  "index.browser.js",
  "operation.js",
  "requests/generators/index.js",
  "server/index.js",
  "ui/base.js",
];

/** Every module reached from the entries over relative imports, each stubbed module replaced by its stub. */
async function reachable(stubbed: boolean): Promise<Map<string, string>> {
  await init;
  const sources = new Map<string, string>();
  const queue = [...ENTRIES];
  while (queue.length > 0) {
    const rel = queue.pop();
    if (rel === undefined || sources.has(rel)) continue;
    const file = path.join(dist, rel);
    const source =
      stubbed && OPENAPI_PLAYGROUND_MODULE.test(file)
        ? await playgroundStub(file, read(rel))
        : read(rel);
    sources.set(rel, source);
    for (const { n } of parse(source, rel)[0]) {
      if (n?.startsWith(".")) queue.push(path.posix.join(path.posix.dirname(rel), n));
    }
  }
  return sources;
}

test("every stubbed module exists in the installed fumadocs-openapi", () => {
  for (const rel of OPENAPI_PLAYGROUND_STUBBED) {
    assert.ok(existsSync(path.join(dist, rel)), rel);
    assert.match(path.join(dist, rel), OPENAPI_PLAYGROUND_MODULE);
  }
});

test("each stub keeps its module's exports and holds none of the playground's code", async () => {
  await init;
  for (const rel of OPENAPI_PLAYGROUND_STUBBED) {
    const source = read(rel);
    const stub = await playgroundStub(path.join(dist, rel), source);
    const names = (text: string) =>
      parse(text, rel)[1]
        .map((e) => e.n)
        .toSorted();
    assert.deepEqual(names(stub), names(source), rel);
    assert.deepEqual(markersIn(stub), [], rel);
    assert.equal(/\bfetch\(|sessionStorage|localStorage/.test(stub), false, rel);
  }
});

test("every marker is in the code the stubs replace", () => {
  const replaced = OPENAPI_PLAYGROUND_STUBBED.map(read).join("\n");
  for (const marker of OPENAPI_PLAYGROUND_MARKERS) assert.ok(replaced.includes(marker), marker);
});

test("the stubs cut every path from the engine's entries to playground code", async () => {
  const unstubbed = [...(await reachable(false))].filter(([, s]) => markersIn(s).length > 0);
  assert.ok(unstubbed.length > 0, "the entries reach no playground code even without the stubs");
  const stubbed = [...(await reachable(true))].filter(([, s]) => markersIn(s).length > 0);
  assert.deepEqual(
    stubbed.map(([rel]) => rel),
    [],
  );
});

test("every export of the auth stub throws instead of running an auth flow", async () => {
  const stub = await playgroundStub(
    path.join(dist, "playground/auth.js"),
    read("playground/auth.js"),
  );
  const url = `data:text/javascript,${encodeURIComponent(stub.replace('"use client";', ""))}`;
  const auth = (await import(url)) as Record<string, () => unknown>;
  const names = Object.keys(auth);
  assert.ok(names.length > 0, "the stub exports something");
  for (const name of names) assert.throws(() => auth[name]?.(), /not included in this build/, name);
});

test("a matched module with no stub, or with other exports, fails the build", async () => {
  await assert.rejects(
    playgroundStub(path.join(dist, "playground/index.js"), read("playground/index.js")),
    /no inert stub/,
  );
  await assert.rejects(
    playgroundStub(
      path.join(dist, "playground/fetcher.js"),
      `${read("playground/fetcher.js")}\nexport const added = 1;`,
    ),
    /exports/,
  );
});

test("modules outside the playground are not matched", () => {
  for (const rel of ["ui/operation/index.js", "utils/create-page.js", "server/index.js"]) {
    assert.equal(OPENAPI_PLAYGROUND_MODULE.test(path.join(dist, rel)), false, rel);
  }
});
