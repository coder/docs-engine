import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { DocSource } from "@coder/docs-config";
import { DocSyncError, syncDocSource } from "./sync";

let dir: string;
let contentDir: string;
let publicDir: string;
let imageSrc: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "docs-sync-"));
  contentDir = path.join(dir, "content", "docs");
  publicDir = path.join(dir, "public");
  imageSrc = path.join(dir, "src-images", "logo.svg");
  await mkdir(path.dirname(imageSrc), { recursive: true });
  await writeFile(imageSrc, "<svg/>");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// A small in-memory corpus: a README homepage, an admin section with an index
// and one child page, one inter-doc link, and one image reference.
function source(): DocSource {
  return {
    files: [
      {
        path: "README.md",
        content: "# About\n\nSee [admin](./admin/index.md) and [users](./admin/users.md).\n",
      },
      { path: "admin/index.md", content: "# Administration\n\nA ![logo](../images/logo.svg).\n" },
      { path: "admin/users.md", content: "# Managing users\n\nBody.\n" },
    ],
    manifest: {
      versions: ["main"],
      routes: [
        { title: "Home", path: "./README.md" },
        {
          title: "Administration",
          path: "./admin/index.md",
          children: [{ title: "Users", path: "./admin/users.md" }],
        },
      ],
    },
    images: [{ path: "/images/logo.svg", sourcePath: imageSrc }],
  };
}

const read = (rel: string) => readFile(path.join(contentDir, rel), "utf8");
const readMeta = async (dir_: string) =>
  JSON.parse(await readFile(path.join(contentDir, dir_, "meta.json"), "utf8"));

test("writes manifest pages with injected frontmatter and the H1 stripped", async () => {
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.equal(result.pagesWritten, 3);

  const index = await read("index.md");
  // H1 "About" wins over the manifest title by default, and is stripped from the body.
  assert.ok(index.startsWith('---\ntitle: "About"\n---\n'));
  assert.doesNotMatch(index, /^#\s+About/m);

  const users = await read("admin/users.md");
  assert.ok(users.startsWith('---\ntitle: "Managing users"\n---\n'));
});

test("rewrites inter-doc links to routes and image links to served paths", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  const index = await read("index.md");
  assert.match(index, /\[admin\]\(\/admin\)/);
  assert.match(index, /\[users\]\(\/admin\/users\)/);
  const admin = await read("admin/index.md");
  assert.match(admin, /\[logo\]\(\/images\/logo\.svg\)/);
});

test("copies every image to its served path under publicDir", async () => {
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.equal(result.imagesCopied, 1);
  const copied = await stat(path.join(publicDir, "images", "logo.svg"));
  assert.ok(copied.isFile());
});

test("generates per-directory meta.json in manifest order", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  assert.deepEqual(await readMeta(""), { pages: ["index", "admin"] });
  assert.deepEqual(await readMeta("admin"), { title: "Administration", pages: ["users"] });
});

test("baseUrl prefixes inter-doc links but not root-absolute image paths", async () => {
  await syncDocSource(source(), { contentDir, publicDir, baseUrl: "/@2.19" });
  const index = await read("index.md");
  assert.match(index, /\[admin\]\(\/@2\.19\/admin\)/);
  const admin = await read("admin/index.md");
  assert.match(admin, /\[logo\]\(\/images\/logo\.svg\)/);
});

test("rootTitle overrides the extracted title of the root page", async () => {
  await syncDocSource(source(), { contentDir, publicDir, rootTitle: "Home" });
  const index = await read("index.md");
  assert.ok(index.startsWith('---\ntitle: "Home"\n---\n'));
});

test("clean re-sync removes stale output from a previous run", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  await writeFile(path.join(contentDir, "stale.md"), "old");
  await syncDocSource(source(), { contentDir, publicDir });
  await assert.rejects(() => read("stale.md"));
});

test("a strict failure leaves the previous synced output untouched", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  const bad = source();
  bad.files[0] = { path: "README.md", content: "# About\n\n[gone](./missing.md)\n" };
  await assert.rejects(() => syncDocSource(bad, { contentDir, publicDir }), DocSyncError);
  // The failed sync must not have cleaned or partially overwritten the last good tree.
  assert.match(await read("index.md"), /See \[admin\]/);
  assert.match(await read("admin/users.md"), /Body\./);
});

test("leaves braces and angle brackets inside raw HTML blocks untouched", async () => {
  const src = source();
  src.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<table>\n<tr><td>{owner}</td><td>< 1 GB</td></tr>\n</table>\n",
  };
  await syncDocSource(src, { contentDir, publicDir });
  const users = await read("admin/users.md");
  // rehype-raw renders a backslash inside an HTML block literally, so the sync
  // must not insert markdown escapes there (DOCS-758).
  assert.match(users, /<td>\{owner\}<\/td><td>< 1 GB<\/td>/);
  assert.doesNotMatch(users, /\\\{|\\</);
});

test("refuses to clean an empty or root contentDir", async () => {
  await assert.rejects(() => syncDocSource(source(), { contentDir: "", publicDir }), /contentDir/);
});

test("strict mode throws DocSyncError on an unmapped inter-doc link", async () => {
  const bad = source();
  bad.files[0] = { path: "README.md", content: "# About\n\n[gone](./missing.md)\n" };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.unmappedLinks.length, 1);
      assert.equal(err.issues.unmappedLinks[0]?.target, "missing.md");
      return true;
    },
  );
});

test("non-strict mode reports issues in the result instead of throwing", async () => {
  const bad = source();
  bad.files[0] = { path: "README.md", content: "# About\n\n[gone](./missing.md)\n" };
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.equal(result.issues.unmappedLinks.length, 1);
  assert.equal(result.pagesWritten, 3);
});
