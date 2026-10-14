import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { parseVersionRedirectsArtifact } from "@coder/docs-manifest";
import { readVersionRedirects } from "./version-redirects.mjs";

async function withDocs(redirects, run) {
  const dir = await mkdtemp(path.join(tmpdir(), "docs-redirects-"));
  try {
    if (redirects !== undefined) await writeFile(path.join(dir, "redirects.json"), redirects);
    return await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a docs tree with no redirects.json still yields an empty artifact", async () => {
  const { body, count } = await withDocs(undefined, readVersionRedirects);
  assert.equal(count, 0);
  assert.deepEqual(parseVersionRedirectsArtifact(body), []);
});

test("an empty array yields an empty artifact", async () => {
  const { body, count } = await withDocs("[]\r\n", readVersionRedirects);
  assert.equal(count, 0);
  assert.deepEqual(parseVersionRedirectsArtifact(body), []);
});

test("new and legacy rules, in an LF or CRLF file, become the same artifact", async () => {
  const rules = [
    { source: "a/*", destination: "b/*", permanent: false },
    { source: "c", destination: "/" },
  ];
  const legacy = [
    { source: "/docs/a/:path*", destination: "/docs/b/:path*", permanent: false },
    { source: "/docs/c", destination: "/docs" },
  ];
  const bodies = [];
  for (const [value, eol] of [
    [rules, "\n"],
    [rules, "\r\n"],
    [legacy, "\r\n"],
  ]) {
    const text = JSON.stringify(value, null, 2).replaceAll("\n", eol);
    bodies.push((await withDocs(text, readVersionRedirects)).body);
  }
  assert.equal(new Set(bodies).size, 1);
  assert.deepEqual(parseVersionRedirectsArtifact(bodies[0]), [
    { source: "a/*", destination: "b/*", permanent: false },
    { source: "c", destination: "/", permanent: true },
  ]);
});

test("an invalid file fails the build and names the file and the rule", async () => {
  await assert.rejects(
    () =>
      withDocs(
        '[\r\n{"source":"a","destination":"https://evil.example/"}\r\n]',
        readVersionRedirects,
      ),
    /docs\/redirects\.json is invalid.*rule 1 \(source "a"\)/,
  );
  await assert.rejects(() => withDocs("{}", readVersionRedirects), /JSON array/);
});
