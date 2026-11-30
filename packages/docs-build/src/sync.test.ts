import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { DocSource, Experiment } from "@coder/docs-config";
import { DocSyncError, syncDocSource } from "./sync.js";

let dir: string;
let contentDir: string;
let publicDir: string;
let imageSrc: string;
let videoSrc: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "docs-sync-"));
  contentDir = path.join(dir, "content", "docs");
  publicDir = path.join(dir, "public");
  imageSrc = path.join(dir, "src-images", "logo.svg");
  await mkdir(path.dirname(imageSrc), { recursive: true });
  await writeFile(imageSrc, "<svg/>");
  videoSrc = path.join(dir, "src-images", "demo.mp4");
  await writeFile(videoSrc, "not really a video");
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
      {
        path: "admin/users.md",
        content:
          '# Managing users\n\nBody.\n\n<video controls>\n  <source src="../images/demo.mp4?raw=true" type="video/mp4" />\n</video>\n',
      },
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
    images: [
      { path: "/images/logo.svg", sourcePath: imageSrc },
      { path: "/images/demo.mp4", sourcePath: videoSrc },
    ],
    // An empty (but present) experiments list: this fixture's pages never use
    // data-feature, and a present list keeps these unrelated tests from
    // tripping the "no docs/experiments.json" warning that a genuinely absent
    // list produces.
    experiments: [],
  };
}

// A minimal DocSource for tests that only care about one or two files: pass a
// map of relative path -> content, plus an optional `experiments` list (the
// version's docs/experiments.json, when the fixture wants one) as a separate
// options argument, so a fixture page actually named "experiments" (or
// "experiments.md") is never swallowed into the experiments list instead of
// being written as a file. The manifest lists every file as a flat top-level
// route so buildFileMap/buildManifestModel see every page as backed and
// included, without needing the full nested admin/users shape the other
// tests exercise.
function fixtureSource(
  files: Record<string, string>,
  options: { experiments?: Experiment[] } = {},
): DocSource {
  const paths = Object.keys(files);
  const fixture: DocSource = {
    files: paths.map((p) => ({ path: p, content: files[p] as string })),
    manifest: {
      versions: ["main"],
      routes: paths.map((p) => ({ title: p, path: `./${p}` })),
    },
    images: [],
  };
  if (options.experiments) fixture.experiments = options.experiments;
  return fixture;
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

test("strips a doctoc table of contents and takes the title from its H1", async () => {
  // The head of code-server's docs/CODE_OF_CONDUCT.md at 910dcd28.
  const page = [
    "<!-- prettier-ignore-start -->",
    "<!-- START doctoc generated TOC please keep comment here to allow auto update -->",
    "<!-- DON'T EDIT THIS SECTION, INSTEAD RE-RUN doctoc TO UPDATE -->",
    "# Contributor Covenant Code of Conduct",
    "",
    "- [Contributor Covenant Code of Conduct](#contributor-covenant-code-of-conduct)",
    "  - [Our Pledge](#our-pledge)",
    "",
    "<!-- END doctoc generated TOC please keep comment here to allow auto update -->",
    "<!-- prettier-ignore-end -->",
    "",
    "# Contributor Covenant Code of Conduct",
    "",
    "## Our Pledge",
    "",
    "In the interest of fostering an open and welcoming environment.",
  ].join("\n");
  await syncDocSource(fixtureSource({ "CODE_OF_CONDUCT.md": page }), { contentDir, publicDir });
  const out = await read("CODE_OF_CONDUCT.md");
  assert.ok(out.startsWith('---\ntitle: "Contributor Covenant Code of Conduct"\n---\n'));
  assert.doesNotMatch(out, /^# /m);
  assert.doesNotMatch(out, /\]\(#/);
  assert.match(out, /^## Our Pledge$/m);
});

test("rewrites inter-doc links to routes and image links to served paths", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  const index = await read("index.md");
  assert.match(index, /\[admin\]\(\/admin\)/);
  assert.match(index, /\[users\]\(\/admin\/users\)/);
  const admin = await read("admin/index.md");
  assert.match(admin, /\[logo\]\(\/images\/logo\.svg\)/);
  // A raw-HTML video source is an asset link too: served path, GitHub query dropped.
  const users = await read("admin/users.md");
  assert.match(users, /<source src="\/images\/demo\.mp4" type="video\/mp4" \/>/);
  assert.doesNotMatch(users, /raw=true/);
});

test("copies every image and video to its served path under publicDir", async () => {
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.equal(result.imagesCopied, 2);
  const copied = await stat(path.join(publicDir, "images", "logo.svg"));
  assert.ok(copied.isFile());
  const video = await stat(path.join(publicDir, "images", "demo.mp4"));
  assert.ok(video.isFile());
});

test("reports each copied image's intrinsic size by served path, and skips non-images", async () => {
  await writeFile(imageSrc, '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"/>');
  const pngSrc = path.join(dir, "src-images", "hero.png");
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12, "ascii");
  png.writeUInt32BE(1600, 16);
  png.writeUInt32BE(900, 20);
  await writeFile(pngSrc, png);
  const src = source();
  src.images.push({ path: "/images/hero.png", sourcePath: pngSrc });
  const result = await syncDocSource(src, { contentDir, publicDir });
  assert.deepEqual(result.imageSizes, {
    "/images/logo.svg": { width: 120, height: 40 },
    "/images/hero.png": { width: 1600, height: 900 },
  });
});

test("rounds a fractional SVG size to a whole pixel", async () => {
  await writeFile(imageSrc, '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="5mm"/>');
  const result = await syncDocSource(source(), { contentDir, publicDir });
  const size = result.imageSizes["/images/logo.svg"];
  assert.ok(size);
  assert.equal(Number.isInteger(size.width), true);
  assert.equal(Number.isInteger(size.height), true);
});

test("imageRemote reports no image sizes", async () => {
  const result = await syncDocSource(source(), {
    contentDir,
    publicDir,
    imageRemote: "https://cdn.example",
  });
  assert.deepEqual(result.imageSizes, {});
});

test("generates per-directory meta.json in manifest order", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  assert.deepEqual(await readMeta(""), { pages: ["index", "admin"] });
  assert.deepEqual(await readMeta("admin"), { title: "Administration", pages: ["users"] });
});

test("baseUrl prefixes inter-doc links and image paths alike", async () => {
  await syncDocSource(source(), { contentDir, publicDir, baseUrl: "/@2.19" });
  const index = await read("index.md");
  assert.match(index, /\[admin\]\(\/@2\.19\/admin\)/);
  const admin = await read("admin/index.md");
  assert.match(admin, /\[logo\]\(\/@2\.19\/images\/logo\.svg\)/);
  const users = await read("admin/users.md");
  assert.match(users, /<source src="\/@2\.19\/images\/demo\.mp4" type="video\/mp4" \/>/);
});

test("baseUrl copies images under the version's own prefix and keys their sizes there", async () => {
  await writeFile(imageSrc, '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"/>');
  const result = await syncDocSource(source(), { contentDir, publicDir, baseUrl: "/@main" });
  assert.equal(result.imagesCopied, 2);
  assert.ok((await stat(path.join(publicDir, "@main", "images", "logo.svg"))).isFile());
  assert.ok((await stat(path.join(publicDir, "@main", "images", "demo.mp4"))).isFile());
  // Nothing lands at the unprefixed path, which the router serves from the mainline.
  await assert.rejects(() => stat(path.join(publicDir, "images", "logo.svg")));
  assert.deepEqual(result.imageSizes, { "/@main/images/logo.svg": { width: 120, height: 40 } });
});

test("two versions sharing one publicDir each keep their own copy of a same-path image", async () => {
  await writeFile(imageSrc, "<svg><title>v2.38</title></svg>");
  await syncDocSource(source(), { contentDir, publicDir, baseUrl: "/v2.38" });
  const mainSrc = path.join(dir, "src-images", "logo-main.svg");
  await writeFile(mainSrc, "<svg><title>main</title></svg>");
  const main = source();
  main.images = [
    { path: "/images/logo.svg", sourcePath: mainSrc },
    { path: "/images/demo.mp4", sourcePath: videoSrc },
  ];
  const result = await syncDocSource(main, { contentDir, publicDir, baseUrl: "/@main" });
  assert.deepEqual(result.issues.imageCollisions, []);
  const older = await readFile(path.join(publicDir, "v2.38", "images", "logo.svg"), "utf8");
  assert.match(older, /v2\.38/);
  const newer = await readFile(path.join(publicDir, "@main", "images", "logo.svg"), "utf8");
  assert.match(newer, /main/);
});

for (const baseUrl of ["v2.19", "/../escape", "/a/./b", "/a//b", "/a\\b"]) {
  test(`baseUrl ${JSON.stringify(baseUrl)} is refused, since it also names a publicDir directory`, async () => {
    await assert.rejects(
      () => syncDocSource(source(), { contentDir, publicDir, baseUrl }),
      /baseUrl must be/,
    );
  });
}

test("baseUrl drops every trailing slash", async () => {
  await syncDocSource(source(), { contentDir, publicDir, baseUrl: "/@2.19//" });
  assert.match(await read("index.md"), /\[admin\]\(\/@2\.19\/admin\)/);
});

test("rootTitle overrides the extracted title of the root page", async () => {
  await syncDocSource(source(), { contentDir, publicDir, rootTitle: "Home" });
  const index = await read("index.md");
  assert.ok(index.startsWith('---\ntitle: "Home"\n---\n'));
});

test("seoTitles writes seo_title on its own routes only, beside the unchanged title", async () => {
  await syncDocSource(source(), {
    contentDir,
    publicDir,
    seoTitles: { "": "Coder Docs: Home | Coder", "admin/users": "Manage Users | Coder Docs" },
  });
  const index = await read("index.md");
  assert.ok(index.startsWith('---\ntitle: "About"\nseo_title: "Coder Docs: Home | Coder"\n---\n'));
  const users = await read("admin/users.md");
  assert.ok(
    users.startsWith('---\ntitle: "Managing users"\nseo_title: "Manage Users | Coder Docs"\n---\n'),
  );
  assert.doesNotMatch(await read("admin/index.md"), /seo_title/);
});

test("seoTitles naming a route the source does not publish fails the sync in either mode", async () => {
  for (const strict of [true, false]) {
    await assert.rejects(
      syncDocSource(source(), {
        contentDir,
        publicDir,
        strict,
        seoTitles: { "admin/users": "Users", guide: "Guide | Coder Docs" },
      }),
      /seoTitles names route\(s\) the source does not publish: "guide"/,
    );
  }
  await assert.rejects(stat(contentDir), { code: "ENOENT" });
});

test("seoTitles rejects a value that is not one non-blank line of at most 120 characters", async () => {
  for (const bad of ["", "  ", "x".repeat(121), "Two\nlines"]) {
    await assert.rejects(
      syncDocSource(source(), { contentDir, publicDir, seoTitles: { "admin/users": bad } }),
      /seoTitles\["admin\/users"\] must be one non-blank line of at most 120 characters/,
    );
  }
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
  // must not insert markdown escapes there.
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

test("strict mode reports an image reference with no source image", async () => {
  const bad = source();
  bad.files[1] = {
    path: "admin/index.md",
    content: "# Administration\n\nA ![gone](../images/missing.svg).\n",
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.unresolvedImages.length, 1);
      assert.equal(err.issues.unresolvedImages[0]?.target, "images/missing.svg");
      return true;
    },
  );
});

test("strict mode reports an unterminated HTML comment by its source line", async () => {
  const bad = source();
  // The opener sits on line 3 of the source file; the reported line must refer
  // to the file the author edits, not the internal post-strip body.
  bad.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<!-- never closed\n\nBody.\n",
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unclosedComments, [{ source: "admin/users.md", line: 3 }]);
      return true;
    },
  );
});

test("strict mode reports an unclosed raw-text element by tag and source line", async () => {
  const bad = source();
  // With allowDangerousHtml + rehype-raw an unclosed <script> swallows every
  // following block and the sanitizer strips the lot, so the page would ship
  // reduced to its H1 with no error.
  bad.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<script>\nvar x = 1\n\nSwallowed body.\n",
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unclosedRawText, [
        { source: "admin/users.md", line: 3, tag: "script" },
      ]);
      return true;
    },
  );
});

test("a closed raw-text element and code-fenced tags pass the strict scan", async () => {
  const src = source();
  src.files[2] = {
    path: "admin/users.md",
    content:
      '# Managing users\n\n<iframe src="https://x"></iframe>\n\n```html\n<script>\n```\n\nUse the `<textarea>` tag.\n',
  };
  const result = await syncDocSource(src, { contentDir, publicDir });
  assert.equal(result.issues.unclosedRawText.length, 0);
});

test("lenient mode records an unclosed raw-text element and still writes the page", async () => {
  const bad = source();
  bad.files[2] = { path: "admin/users.md", content: "# Managing users\n\n<textarea>\n\nBody.\n" };
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.deepEqual(result.issues.unclosedRawText, [
    { source: "admin/users.md", line: 3, tag: "textarea" },
  ]);
  assert.equal(result.pagesWritten, 3);
});

test("strict mode rejects an include that escapes docs/", async () => {
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<include>../../../../.env</include>\n\nBody.\n",
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unresolvedIncludes, [
        {
          source: "admin/users.md",
          line: 3,
          target: "../../../../.env",
          reason: "include path escapes docs/",
        },
      ]);
      assert.deepEqual(err.issues.includeElements, []);
      assert.match(
        err.message,
        /admin\/users\.md:3 <include>\.\.\/\.\.\/\.\.\/\.\.\/\.env<\/include>: include path escapes docs\//,
      );
      return true;
    },
  );
});

test("lenient mode strips an include that escapes docs/ and records it", async () => {
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<include>../../../../.env</include>\n\nBody.\n",
  };
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.deepEqual(
    result.issues.unresolvedIncludes.map((u) => [u.source, u.line]),
    [["admin/users.md", 3]],
  );
  const users = await read("admin/users.md");
  assert.doesNotMatch(users, /include|\.env/);
  assert.match(users, /Body\./);
});

test("an <include> tag spanning lines is still rejected (strict) and stripped (lenient)", async () => {
  // MDX JSX tags may legally contain a newline, so `<include\n>` must not
  // slip past the scan: the arbitrary-file-read primitive must never survive
  // a sync in either mode.
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<include\n>../../../../.env</include>\n\nBody.\n",
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.includeElements, [{ source: "admin/users.md", line: 3 }]);
      return true;
    },
  );
  const lenient = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.deepEqual(lenient.issues.includeElements, [{ source: "admin/users.md", line: 3 }]);
  const users = await read("admin/users.md");
  assert.doesNotMatch(users, /include|\.env/);
  assert.match(users, /Body\./);
});

test("an <include> behind an unclosed raw-text element is still stripped and recorded", async () => {
  // Historical versions sync with strict: false, where an unclosed <script>
  // only records an issue and the page is written anyway. The <include>
  // removal is unconditional: it must not ship just because a raw-text opener
  // earlier in the file made the rest of it opaque to the scanner.
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n<script>\nvar x = 1\n<include cwd>../../../../.env</include>\n",
  };
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.deepEqual(result.issues.unclosedRawText, [
    { source: "admin/users.md", line: 3, tag: "script" },
  ]);
  assert.deepEqual(result.issues.includeElements, [{ source: "admin/users.md", line: 5 }]);
  const users = await read("admin/users.md");
  assert.doesNotMatch(users, /<include/i);
});

test("an <include> shadow-hidden by a partial opener is still rejected and stripped", async () => {
  // `<include x="a <b>`: the unterminated quoted attribute hides the include's
  // ">" from the complete-tag regex, which then matches the later <b> — the
  // opener must still be caught in both modes.
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content: '# Managing users\n\n<include x="a <b>\n../../../../.env\n',
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.includeElements, [{ source: "admin/users.md", line: 3 }]);
      return true;
    },
  );
  const lenient = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.deepEqual(lenient.issues.includeElements, [{ source: "admin/users.md", line: 3 }]);
  const users = await read("admin/users.md");
  assert.doesNotMatch(users, /include|\.env/);
});

test("strict mode reports a tag left unterminated at end of file", async () => {
  // `<div a="` keeps parse5's tokenizer inside the tag to end of input, so the
  // rest of the page is swallowed exactly as with an unclosed raw-text element.
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content: '# Managing users\n\n<div a="\nSwallowed body.\n',
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unterminatedTags, [
        { source: "admin/users.md", line: 3, tag: "div" },
      ]);
      assert.equal(err.issues.unclosedRawText.length, 0);
      return true;
    },
  );
});

test("prose with an apostrophe inside angle brackets passes the strict scan", async () => {
  // parse5 only enters the quoted-attribute state directly after "="; the
  // apostrophe in "team's" is not a value opener. Pre-fix it latched a phantom
  // quote, consumed to EOF, and hard-failed strict syncs (the latest deploy)
  // on plain English via the unterminatedTags group.
  const ok = source();
  ok.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\nEnter <your team's name> here.\n\nMore body.\n",
  };
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.deepEqual(result.issues.unterminatedTags, []);
  assert.deepEqual(result.issues.unclosedRawText, []);
  const users = await read("admin/users.md");
  assert.match(users, /Enter <your team's name> here\./);
  assert.match(users, /More body\./);
});

test("strict mode rejects HTML nested deeper than the depth cap", async () => {
  const bad = source();
  // 150 nested divs: past the cap the recursive sanitizer walk is the next
  // stop, so the sync must fail with an attributed issue instead.
  const depth = 150;
  bad.files[2] = {
    path: "admin/users.md",
    content: `# Managing users\n\n${"<div>".repeat(depth)}x${"</div>".repeat(depth)}\n`,
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.excessiveNesting, [{ source: "admin/users.md", line: 3, depth }]);
      assert.match(err.message, /deeper than 100 levels/);
      return true;
    },
  );
});

test("strict mode reports a conditional-content marker that will not gate", async () => {
  const bad = source();
  // A tier value other than "premium": data-cond accepts only that one value,
  // so the compile step leaves the div alone and the theme's fail-closed rule
  // then hides the section from everyone.
  bad.files[2] = {
    path: "admin/users.md",
    content: '# Managing users\n\n<div data-cond="enterprise">\n\nBody.\n\n</div>\n',
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.conditionalMarkers.length, 1);
      assert.equal(err.issues.conditionalMarkers[0]?.source, "admin/users.md");
      assert.equal(err.issues.conditionalMarkers[0]?.line, 3);
      assert.match(
        err.issues.conditionalMarkers[0]?.reason ?? "",
        /data-cond accepts only "premium"/,
      );
      assert.match(err.message, /will not render as a gate/);
      return true;
    },
  );
});

test('a tab set opened with class="tab" is reported at its source line without failing the sync', async () => {
  const typo = source();
  // Shape of coder/coder docs/user-guides/workspace-access/remote-desktops.md: frontmatter and
  // an H1 the sync drops, then an inner tab set opened with `class="tab"`.
  typo.files[2] = {
    path: "admin/users.md",
    content:
      '---\ndescription: Users\n---\n\n# Managing users\n\n<div class="tabs">\n\n### Linux\n\n<div class="tab">\n\n#### CLI\n\nBody.\n\n</div>\n\n</div>\n',
  };
  const result = await syncDocSource(typo, { contentDir, publicDir, strict: true });
  assert.deepEqual(result.issues.tabClassTypos, [{ source: "admin/users.md", line: 11 }]);
});

// Shape of code-server docs/guide.md with the backticks around the placeholder dropped.
const PROSE_PLACEHOLDER_PAGE =
  "---\ndescription: Users\n---\n\n# Managing users\n\nAt this point, you should be able to access code-server via\nhttps://<your-instance-ip>.\n";

test("strict mode fails on a tag-shaped placeholder in prose, naming the file and line", async () => {
  const bad = source();
  bad.files[2] = { path: "admin/users.md", content: PROSE_PLACEHOLDER_PAGE };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unknownProseTags, [
        { source: "admin/users.md", line: 8, tag: "your-instance-ip" },
      ]);
      assert.match(err.message, /admin\/users\.md:8 <your-instance-ip>/);
      return true;
    },
  );
});

test("lenient mode reports a prose placeholder and still writes the page", async () => {
  const bad = source();
  bad.files[2] = { path: "admin/users.md", content: PROSE_PLACEHOLDER_PAGE };
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.deepEqual(result.issues.unknownProseTags, [
    { source: "admin/users.md", line: 8, tag: "your-instance-ip" },
  ]);
  assert.match(await read("admin/users.md"), /https:\/\/<your-instance-ip>\./);
});

test("a placeholder in inline code passes a strict sync", async () => {
  const ok = source();
  ok.files[2] = {
    path: "admin/users.md",
    content: PROSE_PLACEHOLDER_PAGE.replace(
      "https://<your-instance-ip>",
      "`https://<your-instance-ip>`",
    ),
  };
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.deepEqual(result.issues.unknownProseTags, []);
});

test("a well-formed gate syncs unchanged, markers and all", async () => {
  const ok = source();
  ok.files[2] = {
    path: "admin/users.md",
    content:
      '# Managing users\n\n<div data-cond="premium">\n\nAt <span data-var="access_url"></span>.\n\n</div>\n',
  };
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.equal(result.issues.conditionalMarkers.length, 0);
  const out = await read("admin/users.md");
  assert.match(out, /<div data-cond="premium">/);
  assert.match(out, /<span data-var="access_url"><\/span>/);
});

test("frontmatter that mentions the marker syntax is metadata, not a defect", async () => {
  const ok = source();
  // The description names `data-cond=` the way an authoring guide would. The
  // marker scan must not read frontmatter as markup; only the body counts.
  ok.files[2] = {
    path: "admin/users.md",
    content:
      '---\ntitle: Managing users\ndescription: How data-cond="premium" gates work\n---\n\n# Managing users\n\nBody.\n',
  };
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.equal(result.issues.conditionalMarkers.length, 0);
});

test("body prose that mentions the marker syntax is not a defect", async () => {
  // An authoring page naming `data-cond=` without backticks must not fail the
  // deploy: nothing is hidden, so nothing is wrong (PR #57 review, finding 3).
  const ok = source();
  ok.files[2] = {
    path: "admin/users.md",
    content:
      "# Managing users\n\n<strong>Gating</strong>\n\nSet data-cond= to the tier you need, then press <kbd>Enter</kbd>.\n",
  };
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.equal(result.issues.conditionalMarkers.length, 0);
});

test("a marker defect below frontmatter is still reported at its source line", async () => {
  const bad = source();
  bad.files[2] = {
    path: "admin/users.md",
    content:
      '---\ntitle: Managing users\n---\n\n# Managing users\n\n<div data-cond="enterprise">\n\nBody.\n\n</div>\n',
  };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      // Line 7 of the file the author edits, frontmatter included.
      assert.equal(err.issues.conditionalMarkers[0]?.line, 7);
      return true;
    },
  );
});

test("strict mode reports malformed frontmatter", async () => {
  const bad = source();
  bad.files[2] = { path: "admin/users.md", content: "---\ntitle: [unclosed\n---\n\nBody.\n" };
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.malformedFrontmatter.length, 1);
      assert.equal(err.issues.malformedFrontmatter[0]?.source, "admin/users.md");
      return true;
    },
  );
});

test("strict mode reports an output collision between manifest pages", async () => {
  const bad = source();
  // admin.md maps into the admin/ directory route, so it collides with
  // admin/index.md on the same output path.
  bad.files.push({ path: "admin.md", content: "# Admin dupe\n" });
  bad.manifest.routes.push({ title: "Admin dupe", path: "./admin.md" });
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.outputCollisions.length, 1);
      assert.equal(err.issues.outputCollisions[0]?.outRel, "admin/index.md");
      assert.deepEqual(err.issues.outputCollisions[0]?.sources.toSorted(), [
        "admin.md",
        "admin/index.md",
      ]);
      return true;
    },
  );
});

test("strict mode reports a manifest route with no backing file", async () => {
  const bad = source();
  bad.manifest.routes.push({ title: "Ghost", path: "./ghost.md" });
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.missingManifestRoutes.length, 1);
      assert.equal(err.issues.missingManifestRoutes[0]?.route, "ghost");
      return true;
    },
  );
});

test("a manifest route backed by an .mdx source names the .md-only constraint", async () => {
  const bad = source();
  // read-tree collects .mdx files, but the sync emits only .md pages; the
  // failure must say so instead of reading as a missing file.
  bad.files.push({ path: "guide.mdx", content: "# Guide\n" });
  bad.manifest.routes.push({ title: "Guide", path: "./guide.mdx" });
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.equal(err.issues.missingManifestRoutes.length, 1);
      assert.match(err.message, /\.mdx sources are not synced; only \.md pages are emitted/);
      return true;
    },
  );
});

test("strips source frontmatter and the H1 together, preferring the frontmatter title", async () => {
  const src = source();
  src.files[2] = {
    path: "admin/users.md",
    content: "---\ntitle: Config\ndescription: From fm\n---\n\n# Config heading\n\nBody.\n",
  };
  await syncDocSource(src, { contentDir, publicDir });
  const users = await read("admin/users.md");
  assert.ok(users.startsWith('---\ntitle: "Config"\ndescription: "From fm"\n---\n'));
  // Neither the source frontmatter block nor the body H1 survives below the
  // injected frontmatter.
  assert.doesNotMatch(users, /# Config heading/);
  assert.equal((users.match(/^---$/gm) ?? []).length, 2);
  assert.match(users, /Body\./);
});

test("injects the manifest description when the source has none", async () => {
  const src = source();
  const admin = src.manifest.routes[1];
  assert.ok(admin?.children?.[0]);
  admin.children[0].description = "Manage users";
  await syncDocSource(src, { contentDir, publicDir });
  const users = await read("admin/users.md");
  assert.ok(users.startsWith('---\ntitle: "Managing users"\ndescription: "Manage users"\n---\n'));
});

test("imageRemote serves images from the remote base and skips the copy", async () => {
  const result = await syncDocSource(source(), {
    contentDir,
    publicDir,
    imageRemote: "https://cdn.example",
  });
  assert.equal(result.imagesCopied, 0);
  const admin = await read("admin/index.md");
  assert.match(admin, /\[logo\]\(https:\/\/cdn\.example\/images\/logo\.svg\)/);
  await assert.rejects(() => stat(path.join(publicDir, "images", "logo.svg")));
});

test("sourceLink rewrites links that escape the docs corpus", async () => {
  const src = source();
  src.files[2] = {
    path: "admin/users.md",
    content: "# Managing users\n\n[code](../../coderd/main.go)\n",
  };
  await syncDocSource(src, {
    contentDir,
    publicDir,
    sourceLink: (repoRel) => `https://github.com/coder/coder/blob/main/${repoRel}`,
  });
  const users = await read("admin/users.md");
  assert.match(
    users,
    /\[code\]\(https:\/\/github\.com\/coder\/coder\/blob\/main\/coderd\/main\.go\)/,
  );
});

test("sourceLink records each page's own source file in its frontmatter", async () => {
  await syncDocSource(source(), {
    contentDir,
    publicDir,
    sourceLink: (repoRel) => `https://github.com/coder/coder/blob/main/${repoRel}`,
  });
  // The route mapping renames files, so the frontmatter is the only place the
  // repo-relative path survives to render time.
  assert.match(
    await read("admin/users.md"),
    /^source_url: "https:\/\/github\.com\/coder\/coder\/blob\/main\/docs\/admin\/users\.md"$/m,
  );
  assert.match(
    await read("index.md"),
    /^source_url: "https:\/\/github\.com\/coder\/coder\/blob\/main\/docs\/README\.md"$/m,
  );
});

test("beside source_url the page records the repo-relative path it points at", async () => {
  await syncDocSource(source(), {
    contentDir,
    publicDir,
    sourceLink: (repoRel) => `https://github.com/coder/coder/blob/release/2.36/${repoRel}`,
  });
  assert.match(await read("admin/users.md"), /^source_path: "docs\/admin\/users\.md"$/m);
  assert.match(await read("index.md"), /^source_path: "docs\/README\.md"$/m);
});

test("without sourceLink no page carries a source_url or source_path", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  assert.doesNotMatch(await read("admin/users.md"), /source_url|source_path/);
});

test("a path sourceLink declines records neither key", async () => {
  await syncDocSource(source(), { contentDir, publicDir, sourceLink: () => null });
  assert.doesNotMatch(await read("admin/users.md"), /source_url|source_path/);
});

test("counts source files the manifest omits without writing them", async () => {
  const src = source();
  src.files.push({ path: "orphan.md", content: "# Orphan\n" });
  const result = await syncDocSource(src, { contentDir, publicDir });
  assert.equal(result.pagesWritten, 3);
  assert.equal(result.skippedNonManifest, 1);
  await assert.rejects(() => read("orphan.md"));
});

test("overwriting a same-path image with different bytes is recorded, not fatal", async () => {
  // Two syncs with the same baseUrl (here the root) write the same served path,
  // so a copy with different bytes replaces what the earlier sync left there.
  // That is recorded as an advisory issue — never a strict failure.
  await syncDocSource(source(), { contentDir, publicDir });
  const otherSrc = path.join(dir, "src-images", "logo-v2.svg");
  await writeFile(otherSrc, "<svg><title>changed</title></svg>");
  const second = source();
  second.images = [
    { path: "/images/logo.svg", sourcePath: otherSrc },
    { path: "/images/demo.mp4", sourcePath: videoSrc },
  ];
  // Strict mode must not throw on the collision.
  const result = await syncDocSource(second, { contentDir, publicDir });
  assert.deepEqual(result.issues.imageCollisions, [{ path: "images/logo.svg", source: otherSrc }]);
  // The copy still happens: last writer wins, as before.
  const copied = await readFile(path.join(publicDir, "images", "logo.svg"), "utf8");
  assert.match(copied, /changed/);
});

test("re-copying an identical image records no collision", async () => {
  await syncDocSource(source(), { contentDir, publicDir });
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.deepEqual(result.issues.imageCollisions, []);
});

test("non-strict mode reports issues in the result instead of throwing", async () => {
  const bad = source();
  bad.files[0] = { path: "README.md", content: "# About\n\n[gone](./missing.md)\n" };
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.equal(result.issues.unmappedLinks.length, 1);
  assert.equal(result.pagesWritten, 3);
});

test("lists the route of every written page for cross-version slug lookups", async () => {
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.deepEqual(result.pages.toSorted(), ["", "admin", "admin/users"]);
  assert.equal(result.pages.length, result.pagesWritten);
});

test("sync passes premium_callout through and lists the page's experiments in frontmatter", async () => {
  const src = fixtureSource(
    {
      "index.md":
        '---\ntitle: Home\npremium_callout: Needs **Premium**.\n---\n\n<div data-cond="premium">\n\nP\n\n</div>\n\n<div data-feature="alpha">\n\nA\n\n</div>\n',
    },
    { experiments: [{ id: "alpha", displayName: "Alpha Flag", description: "", safe: true }] },
  );
  const result = await syncDocSource(src, { contentDir, publicDir });
  const out = await read("index.md");
  assert.match(out, /^premium_callout: "Needs \*\*Premium\*\*\."$/m);
  assert.match(out, /^experiments: \{"alpha":"Alpha Flag"\}$/m);
  assert.equal(result.experimentsValidated, true);
});

test("sync fails strictly on a data-feature flag the version does not know", async () => {
  const src = fixtureSource(
    { "index.md": '# Home\n\n<div data-feature="nope">\n\nA\n\n</div>\n' },
    { experiments: [] },
  );
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    /nope.*index\.md:3|index\.md:3.*nope/s,
  );
});

// One test, three assertions in order, because the "warn once" state is a
// module-level flag: a corpus with no `data-feature` marker must be silent, the
// first version that has one warns, and no later version warns again. Splitting
// these would make each case depend on which of the others ran first.
test("the missing-experiments.json warning fires once per process, and only for a corpus that uses a flag", async () => {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (message: string) => warnings.push(String(message));
  try {
    // No experiments.json and no marker anywhere: nothing to validate, so
    // nothing to say.
    const silent = await syncDocSource(fixtureSource({ "index.md": "# Home\n\nBody.\n" }), {
      contentDir,
      publicDir,
    });
    assert.equal(silent.experimentsValidated, false);
    assert.deepEqual(
      warnings.filter((w) => /experiments\.json/.test(w)),
      [],
    );

    const withFlag = () =>
      fixtureSource({ "index.md": '# Home\n\n<div data-feature="anything">\n\nA\n\n</div>\n' });
    const result = await syncDocSource(withFlag(), { contentDir, publicDir });
    assert.equal(result.experimentsValidated, false);
    assert.equal(warnings.filter((w) => /experiments\.json/.test(w)).length, 1);

    // A second version of the same corpus adds no new information.
    await syncDocSource(withFlag(), { contentDir, publicDir });
    assert.equal(warnings.filter((w) => /experiments\.json/.test(w)).length, 1);
  } finally {
    console.warn = original;
  }
});

// Each of these names a distinct malformed premium_callout shape (the spec's
// "non-empty string, at most 1,000 characters") and asserts on the reported
// `issues.invalidPremiumCallout` entry itself, not just that the sync throws,
// so a future change that quietly stopped reporting one shape (while still
// throwing for some other, unrelated reason) would not stay green.
function assertInvalidPremiumCallout(err: unknown): true {
  assert.ok(err instanceof DocSyncError);
  assert.equal(err.issues.invalidPremiumCallout.length, 1);
  assert.equal(err.issues.invalidPremiumCallout[0]?.source, "index.md");
  assert.match(err.issues.invalidPremiumCallout[0]?.reason ?? "", /premium_callout/);
  assert.match(err.message, /index\.md.*premium_callout|premium_callout.*index\.md/s);
  return true;
}

test("sync rejects an oversized premium_callout, naming the file", async () => {
  const long = "x".repeat(1001);
  const src = fixtureSource(
    { "index.md": `---\ntitle: Home\npremium_callout: ${long}\n---\n\nBody\n` },
    // Not the flag-validation test: give it an experiments list so it does
    // not also trip the no-docs/experiments.json warning.
    { experiments: [] },
  );
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    assertInvalidPremiumCallout,
  );
});

test("sync rejects an empty premium_callout, naming the file", async () => {
  const src = fixtureSource(
    { "index.md": '---\ntitle: Home\npremium_callout: ""\n---\n\nBody\n' },
    { experiments: [] },
  );
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    assertInvalidPremiumCallout,
  );
});

test("sync rejects a whitespace-only premium_callout, naming the file", async () => {
  const src = fixtureSource(
    { "index.md": '---\ntitle: Home\npremium_callout: "   "\n---\n\nBody\n' },
    { experiments: [] },
  );
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    assertInvalidPremiumCallout,
  );
});

test("sync rejects a non-string premium_callout (a number), naming the file", async () => {
  const src = fixtureSource(
    { "index.md": "---\ntitle: Home\npremium_callout: 42\n---\n\nBody\n" },
    { experiments: [] },
  );
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    assertInvalidPremiumCallout,
  );
});

test("sync rejects a non-string premium_callout (a YAML list), naming the file", async () => {
  const src = fixtureSource(
    { "index.md": "---\ntitle: Home\npremium_callout:\n  - a\n  - b\n---\n\nBody\n" },
    { experiments: [] },
  );
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    assertInvalidPremiumCallout,
  );
});

test("sync passes toc_depth through as a number, and writes nothing for a page without it", async () => {
  const src = fixtureSource(
    {
      "index.md": "---\ntitle: Home\ntoc_depth: 4\n---\n\nBody\n",
      "plain.md": "# Plain\n\nBody\n",
    },
    { experiments: [] },
  );
  await syncDocSource(src, { contentDir, publicDir });
  assert.match(await read("index.md"), /^toc_depth: 4$/m);
  assert.doesNotMatch(await read("plain.md"), /toc_depth/);
});

// Like assertInvalidPremiumCallout: each malformed shape asserts on the
// reported `issues.invalidTocDepth` entry itself, so a change that quietly
// stopped reporting one shape could not stay green behind some other failure.
function assertInvalidTocDepth(err: unknown): true {
  assert.ok(err instanceof DocSyncError);
  assert.equal(err.issues.invalidTocDepth.length, 1);
  assert.equal(err.issues.invalidTocDepth[0]?.source, "index.md");
  assert.match(err.issues.invalidTocDepth[0]?.reason ?? "", /toc_depth.*2 to 6/);
  assert.match(err.message, /index\.md.*toc_depth|toc_depth.*index\.md/s);
  return true;
}

for (const [label, value] of [
  ["out of range (7)", "7"],
  ["below the shallowest useful cap (1)", "1"],
  ["a fraction", "3.5"],
  ['a quoted numeric string ("4")', '"4"'],
  ["a list", "[2, 3]"],
] as const) {
  test(`sync rejects a toc_depth that is ${label}, naming the file`, async () => {
    const src = fixtureSource(
      { "index.md": `---\ntitle: Home\ntoc_depth: ${value}\n---\n\nBody\n` },
      { experiments: [] },
    );
    await assert.rejects(
      () => syncDocSource(src, { contentDir, publicDir }),
      assertInvalidTocDepth,
    );
  });
}

test("sync passes an operation page's _openapi method through for the sidebar badge", async () => {
  const src = fixtureSource(
    {
      "index.md": "---\ntitle: List users\n_openapi:\n  method: GET\n---\n\nBody\n",
      "plain.md": "# Plain\n\nBody\n",
    },
    { experiments: [] },
  );
  await syncDocSource(src, { contentDir, publicDir });
  assert.match(await read("index.md"), /^_openapi: \{"method":"get"\}$/m);
  assert.doesNotMatch(await read("plain.md"), /_openapi/);
});

test("sync passes a deprecated operation page's _openapi deprecated flag through for the sidebar", async () => {
  const src = fixtureSource(
    {
      "index.md":
        "---\ntitle: List users\n_openapi:\n  method: GET\n  deprecated: true\n---\n\nBody\n",
    },
    { experiments: [] },
  );
  await syncDocSource(src, { contentDir, publicDir });
  assert.match(await read("index.md"), /^_openapi: \{"method":"get","deprecated":true\}$/m);
});

for (const [label, value] of [
  ["a deprecated that is not true", '{ method: "get", deprecated: "yes" }'],
  ["an unknown method", '{ method: "fetch" }'],
  ["a method that is not a string", "{ method: 1 }"],
  ["a key other than method", '{ method: "get", webhook: true }'],
  ["not a mapping", '"get"'],
] as const) {
  test(`sync rejects an _openapi that is ${label}, naming the file`, async () => {
    const src = fixtureSource(
      { "index.md": `---\ntitle: Home\n_openapi: ${value}\n---\n\nBody\n` },
      { experiments: [] },
    );
    await assert.rejects(
      () => syncDocSource(src, { contentDir, publicDir }),
      (err: unknown) => {
        assert.ok(err instanceof DocSyncError);
        assert.equal(err.issues.invalidOpenApi.length, 1);
        assert.equal(err.issues.invalidOpenApi[0]?.source, "index.md");
        assert.match(err.message, /index\.md.*_openapi|_openapi.*index\.md/s);
        return true;
      },
    );
  });
}

// The manifest is the only source of a page's state: the fixture puts it on
// the manifest node, and the sync writes it as a JSON array (a valid YAML flow
// sequence) so the page schema reads back exactly the manifest's list.
function statefulSource(
  state: unknown,
  pagePath = "gated.md",
  content = "# Gated\n\nBody\n",
): DocSource {
  return {
    files: [
      { path: pagePath, content },
      { path: "plain.md", content: "# Plain\n\nBody\n" },
    ],
    manifest: {
      versions: ["main"],
      routes: [
        { title: "Gated", path: `./${pagePath}`, state: state as string[] },
        { title: "Plain", path: "./plain.md" },
      ],
    },
    images: [],
    experiments: [],
  };
}

test("sync writes a page's manifest state after premium_callout, and nothing for a page without it", async () => {
  const src = statefulSource(
    ["premium", "beta"],
    "gated.md",
    "---\npremium_callout: Needs **Premium**.\n---\n\n# Gated\n\nBody\n",
  );
  await syncDocSource(src, { contentDir, publicDir });
  const gated = await read("gated.md");
  assert.match(gated, /^state: \["premium","beta"\]$/m);
  assert.ok(
    gated.indexOf("premium_callout:") < gated.indexOf("state:"),
    "state follows premium_callout",
  );
  assert.doesNotMatch(await read("plain.md"), /^state:/m);
});

test("sync dedupes a repeated state and keeps the manifest's order", async () => {
  await syncDocSource(statefulSource(["beta", "premium", "beta"]), { contentDir, publicDir });
  assert.match(await read("gated.md"), /^state: \["beta","premium"\]$/m);
});

test("sync writes no state for an empty manifest list", async () => {
  await syncDocSource(statefulSource([]), { contentDir, publicDir });
  assert.doesNotMatch(await read("gated.md"), /^state:/m);
});

test("sync rejects an unknown state, naming the file, the value, and the allowed values", async () => {
  await assert.rejects(
    () => syncDocSource(statefulSource(["premium", "gold"]), { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.invalidState, [{ source: "gated.md", value: "gold" }]);
      assert.match(err.message, /gated\.md.*gold|gold.*gated\.md/s);
      assert.match(err.message, /premium/);
      assert.match(err.message, /early access/);
      return true;
    },
  );
});

test("a lenient sync records an unknown state and writes only the known ones", async () => {
  const result = await syncDocSource(statefulSource(["gold", "beta"]), {
    contentDir,
    publicDir,
    strict: false,
  });
  assert.deepEqual(result.issues.invalidState, [{ source: "gated.md", value: "gold" }]);
  assert.match(await read("gated.md"), /^state: \["beta"\]$/m);
});

// The CLI reference hierarchy: a command with visible subcommands
// gets its own index.md, whose route is the directory itself, so the
// manifest node's title doubles as that directory's meta.json title; a leaf
// command page's manifest node names only its own segment, not the full
// command. The generator writes every title in this hierarchy as a single
// code span wrapped in one pair of backticks.
function cliSource(): DocSource {
  return {
    files: [
      {
        path: "reference/cli/oauth2-provider/dcr/index.md",
        content: ["---", 'title: "`coder oauth2-provider dcr`"', "---", "", "Body.", ""].join("\n"),
      },
      {
        path: "reference/cli/oauth2-provider/dcr/disable.md",
        content: [
          "---",
          'title: "`coder oauth2-provider dcr disable`"',
          "---",
          "",
          "Body.",
          "",
        ].join("\n"),
      },
    ],
    manifest: {
      versions: ["main"],
      routes: [
        {
          title: "`dcr`",
          path: "./reference/cli/oauth2-provider/dcr/index.md",
          children: [
            { title: "`disable`", path: "./reference/cli/oauth2-provider/dcr/disable.md" },
          ],
        },
      ],
    },
    images: [],
    experiments: [],
  };
}

test("sync writes nav_title for a CLI leaf whose manifest title is a code title that differs from its own", async () => {
  await syncDocSource(cliSource(), { contentDir, publicDir });
  const disable = await read("reference/cli/oauth2-provider/dcr/disable.md");
  assert.match(disable, /^title: "`coder oauth2-provider dcr disable`"$/m);
  assert.match(disable, /^nav_title: "`disable`"$/m);
});

test("sync writes nav_title for a command's own index page the same way", async () => {
  await syncDocSource(cliSource(), { contentDir, publicDir });
  const dcrIndex = await read("reference/cli/oauth2-provider/dcr/index.md");
  assert.match(dcrIndex, /^title: "`coder oauth2-provider dcr`"$/m);
  assert.match(dcrIndex, /^nav_title: "`dcr`"$/m);
});

test("the dcr folder's meta.json title is the manifest node's own code title", async () => {
  await syncDocSource(cliSource(), { contentDir, publicDir });
  const meta = await readMeta("reference/cli/oauth2-provider/dcr");
  assert.equal(meta.title, "`dcr`");
});

test("sync writes no nav_title when the manifest title differs from the page's but is not itself a code title", async () => {
  const src: DocSource = {
    files: [{ path: "workspaces.md", content: "# Manage workspaces\n\nBody.\n" }],
    manifest: {
      versions: ["main"],
      routes: [{ title: "Workspace Management", path: "./workspaces.md" }],
    },
    images: [],
    experiments: [],
  };
  await syncDocSource(src, { contentDir, publicDir });
  const page = await read("workspaces.md");
  assert.match(page, /^title: "Manage workspaces"$/m);
  assert.doesNotMatch(page, /^nav_title:/m);
});

test("manifest defects skipped by a lenient parse are reported without failing a strict sync", async () => {
  const skipped = source();
  skipped.manifestIssues = [{ path: "routes[2].title", message: "Invalid input: expected string" }];
  const result = await syncDocSource(skipped, { contentDir, publicDir });
  assert.deepEqual(result.issues.invalidManifestNodes, skipped.manifestIssues);
  assert.equal(result.pagesWritten, 3);
});

test("a cleanly parsed manifest reports no manifest defects", async () => {
  const result = await syncDocSource(source(), { contentDir, publicDir });
  assert.deepEqual(result.issues.invalidManifestNodes, []);
});

// Shaped on coder/coder's docs/admin/external-auth/index.md: a directory whose
// only page is its own index.md, beside an admin/ folder that has child pages.
function loneIndexSource(): DocSource {
  return {
    files: [
      {
        path: "README.md",
        content: "# About\n\nSee [external auth](./admin/external-auth/index.md).\n",
      },
      { path: "admin/index.md", content: "# Administration\n\nBody.\n" },
      { path: "admin/users.md", content: "# Managing users\n\nBody.\n" },
      {
        path: "admin/integrations/jfrog-artifactory.md",
        content: "# JFrog Artifactory\n\nBody.\n",
      },
      {
        path: "admin/external-auth/index.md",
        content: [
          "# External Authentication",
          "",
          "Coder supports external authentication via OAuth2.0.",
          "",
          "![External auth flow](./diagram.png)",
          "",
          "Refer to [managing users](../users.md#roles) first.",
          "",
          "Use [`external-auth`](../../reference/cli/external-auth.md) in the Coder CLI to access a token within the workspace:",
          "",
          "Visit the [JFrog Artifactory](../../admin/integrations/jfrog-artifactory.md) guide for instructions on how to set up for JFrog Artifactory.",
          "",
          "   ![Register GitHub App](../../images/admin/github-app-register.png)",
          "",
        ].join("\n"),
      },
      { path: "reference/cli/external-auth.md", content: "# external-auth\n\nBody.\n" },
    ],
    manifest: {
      versions: ["main"],
      routes: [
        { title: "Home", path: "./README.md" },
        {
          title: "Administration",
          path: "./admin/index.md",
          children: [
            { title: "Users", path: "./admin/users.md" },
            { title: "External Authentication", path: "./admin/external-auth/index.md" },
            { title: "JFrog Artifactory", path: "./admin/integrations/jfrog-artifactory.md" },
          ],
        },
        { title: "external-auth", path: "./reference/cli/external-auth.md" },
      ],
    },
    images: [
      { path: "/admin/external-auth/diagram.png", sourcePath: imageSrc },
      { path: "/images/admin/github-app-register.png", sourcePath: imageSrc },
    ],
    experiments: [],
  };
}

const exists = (rel: string) =>
  stat(path.join(contentDir, rel)).then(
    () => true,
    () => false,
  );

test("a directory whose only page is its own index.md is written as a flat page", async () => {
  const result = await syncDocSource(loneIndexSource(), { contentDir, publicDir });
  assert.ok(await exists("admin/external-auth.md"));
  assert.equal(await exists("admin/external-auth/index.md"), false);
  assert.equal(await exists("admin/external-auth/meta.json"), false);
  assert.ok(result.pages.includes("admin/external-auth"));
  assert.match(await read("index.md"), /\[external auth\]\(\/admin\/external-auth\)/);
  assert.deepEqual(await readMeta("admin"), {
    title: "Administration",
    pages: ["users", "external-auth", "integrations"],
  });
});

test("a flattened page's relative links and images resolve against its source path", async () => {
  await syncDocSource(loneIndexSource(), { contentDir, publicDir });
  const page = await read("admin/external-auth.md");
  assert.match(page, /!\[External auth flow\]\(\/admin\/external-auth\/diagram\.png\)/);
  assert.match(page, /\[managing users\]\(\/admin\/users#roles\)/);
  assert.match(page, /\[`external-auth`\]\(\/reference\/cli\/external-auth\)/);
  assert.match(page, /\[JFrog Artifactory\]\(\/admin\/integrations\/jfrog-artifactory\)/);
  assert.match(page, /!\[Register GitHub App\]\(\/images\/admin\/github-app-register\.png\)/);
  await stat(path.join(publicDir, "admin", "external-auth", "diagram.png"));
});

test("a flattened page's source_path still names its index.md upstream", async () => {
  await syncDocSource(loneIndexSource(), {
    contentDir,
    publicDir,
    sourceLink: (repoRel) => `https://github.com/coder/coder/blob/release/2.37/${repoRel}`,
  });
  const page = await read("admin/external-auth.md");
  assert.match(page, /^source_path: "docs\/admin\/external-auth\/index\.md"$/m);
  assert.match(
    page,
    /^source_url: "https:\/\/github\.com\/coder\/coder\/blob\/release\/2\.37\/docs\/admin\/external-auth\/index\.md"$/m,
  );
});

test("a directory with an index.md and child pages stays a folder", async () => {
  await syncDocSource(loneIndexSource(), { contentDir, publicDir });
  assert.ok(await exists("admin/index.md"));
  assert.equal(await exists("admin.md"), false);
  assert.deepEqual(await readMeta("admin"), {
    title: "Administration",
    pages: ["users", "external-auth", "integrations"],
  });
});

test("an index.md whose only other pages sit in a subdirectory stays a folder", async () => {
  const src = loneIndexSource();
  src.files.push({ path: "admin/external-auth/github/app.md", content: "# GitHub App\n\nBody.\n" });
  const externalAuth = src.manifest.routes[1]?.children?.[1];
  assert.ok(externalAuth);
  externalAuth.children = [{ title: "GitHub App", path: "./admin/external-auth/github/app.md" }];
  await syncDocSource(src, { contentDir, publicDir });
  assert.ok(await exists("admin/external-auth/index.md"));
  assert.equal(await exists("admin/external-auth.md"), false);
  assert.deepEqual(await readMeta("admin/external-auth"), {
    title: "External Authentication",
    pages: ["github"],
  });
});

test("a child page dropped in lenient mode does not keep its parent index a folder", async () => {
  const src = loneIndexSource();
  src.files.push({
    path: "admin/external-auth/github/app.md",
    content: "---\ntitle: [unclosed\n---\n\nBody.\n",
  });
  const externalAuth = src.manifest.routes[1]?.children?.[1];
  assert.ok(externalAuth);
  externalAuth.children = [{ title: "GitHub App", path: "./admin/external-auth/github/app.md" }];
  const result = await syncDocSource(src, { contentDir, publicDir, strict: false });
  assert.deepEqual(
    result.issues.malformedFrontmatter.map((i) => i.source),
    ["admin/external-auth/github/app.md"],
  );
  assert.ok(await exists("admin/external-auth.md"));
  assert.equal(await exists("admin/external-auth/index.md"), false);
  assert.equal(await exists("admin/external-auth/meta.json"), false);
  assert.equal(await exists("admin/external-auth/github/meta.json"), false);
});

test("strict mode rejects blockquote and list nesting past the cap before parsing the page", async () => {
  for (const [name, body, depth] of [
    ["blockquotes", `${">".repeat(1000)} x`, 1000],
    ["lists", `${"- ".repeat(500)}x`, 500],
    [
      "indented lists",
      Array.from({ length: 300 }, (_, i) => `${" ".repeat(i * 2)}- x`).join("\n"),
      300,
    ],
  ] as const) {
    const bad = source();
    bad.files[2] = { path: "admin/users.md", content: `# Managing users\n\n${body}\n` };
    const start = performance.now();
    await assert.rejects(
      () => syncDocSource(bad, { contentDir, publicDir }),
      (err: unknown) => {
        assert.ok(err instanceof DocSyncError, name);
        assert.deepEqual(err.issues.excessiveContainerNesting, [
          { source: "admin/users.md", line: 3 + (name === "indented lists" ? 299 : 0), depth },
        ]);
        assert.match(err.message, /blockquotes or lists nested deeper than 100 levels/);
        return true;
      },
      name,
    );
    assert.ok(performance.now() - start < 5000, name);
  }
});

test("strict mode accepts the nesting the corpus writes", async () => {
  const ok = source();
  ok.files[2] = {
    path: "admin/users.md",
    content:
      "# Managing users\n\n> [!NOTE]\n> - a\n>   - b\n>     - c\n\n1. one\n   - two\n     - three\n",
  };
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.deepEqual(result.issues.excessiveContainerNesting, []);
});

test("strict mode rejects a page whose route lands under a path the app writes itself", async () => {
  for (const file of [
    "api/search.md",
    "api/search-semantic/index.md",
    "_next/guide.md",
    "API/Search.md",
  ]) {
    const bad = fixtureSource({ "README.md": "# Home\n", [file]: "# Page\n" });
    await assert.rejects(
      () => syncDocSource(bad, { contentDir, publicDir }),
      (err: unknown) => {
        assert.ok(err instanceof DocSyncError, file);
        assert.deepEqual(
          err.issues.reservedPaths.map((p) => p.source),
          [file],
        );
        assert.match(err.message, /URL the docs apps own/);
        return true;
      },
      file,
    );
  }
});

test("strict mode rejects an image at a name the app or router owns", async () => {
  for (const served of [
    "llms.mdx/diagram.png",
    "guides/llms.mdx/diagram.png",
    "favicon.ico",
    "Sitemap.XML",
    "api/search",
    "_next/static/x.svg",
    "_publish.json",
  ]) {
    const bad = fixtureSource({ "README.md": "# Home\n" });
    bad.images = [{ path: `/${served}`, sourcePath: imageSrc }];
    await assert.rejects(
      () => syncDocSource(bad, { contentDir, publicDir }),
      (err: unknown) => {
        assert.ok(err instanceof DocSyncError, served);
        assert.deepEqual(
          err.issues.reservedPaths.map((p) => p.path),
          [served],
        );
        return true;
      },
      served,
    );
  }
});

test("lenient mode reports a reserved image and does not copy it", async () => {
  const bad = fixtureSource({ "README.md": "# Home\n" });
  bad.images = [
    { path: "/llms.mdx/diagram.svg", sourcePath: imageSrc },
    { path: "/images/ok.svg", sourcePath: imageSrc },
  ];
  const result = await syncDocSource(bad, { contentDir, publicDir, strict: false });
  assert.equal(result.issues.reservedPaths.length, 1);
  assert.equal(result.imagesCopied, 1);
  await assert.rejects(() => stat(path.join(publicDir, "llms.mdx")));
});

test("pages and images the corpus writes are not reserved", async () => {
  const ok = fixtureSource({
    "README.md": "# Home\n",
    "api/index.md": "# API\n",
    "reference/api/search.md": "# Search\n",
    "llms-guide.md": "# Guide\n",
  });
  ok.images = [
    { path: "/images/api/search.svg", sourcePath: imageSrc },
    { path: "/images/favicon.svg", sourcePath: imageSrc },
  ];
  const result = await syncDocSource(ok, { contentDir, publicDir });
  assert.deepEqual(result.issues.reservedPaths, []);
});

// A code-server-shaped source: a flat docs/ folder whose hierarchy lives only in
// manifest.json, with lines copied from coder/code-server's docs.
function flatSource(): DocSource {
  const page = (title: string, body = "") => `# ${title}\n\n${body}`;
  const files: Record<string, string> = {
    "README.md": page(
      "code-server",
      "[![See latest](https://img.shields.io/static/v1?label=Docs&message=see%20latest&color=blue)](https://coder.com/docs/code-server/latest)\n\nRead the [latest docs](https://coder.com/docs/code-server/latest)\n\nSee [requirements](https://coder.com/docs/code-server/latest/requirements) for minimum specs, as well as instructions\n",
    ),
    "requirements.md": page("Requirements"),
    "install.md": page("Install", "Or use [Helm](https://coder.com/docs/code-server/main/helm).\n"),
    "npm.md": page("npm"),
    "helm.md": page(
      "Helm",
      "> **Tip**: You can use the default [values.yaml](../ci/helm-chart/values.yaml)\n",
    ),
    "guide.md": page("Setup Guide"),
    "termux.md": page("Termux"),
    "collaboration.md": page(
      "Collaboration",
      "   Another option would be to add a value in code-server's [config file](https://coder.com/docs/code-server/latest/FAQ#how-does-the-config-file-work).\n",
    ),
    "FAQ.md": page("FAQ"),
    "CONTRIBUTING.md": page("Contributing", "These live under [test/unit](../test/unit).\n"),
    "MAINTAINING.md": page(
      "Maintaining",
      "docs](https://coder.com/docs/code-server/latest/CONTRIBUTING#test).\n",
    ),
  };
  return {
    files: Object.entries(files).map(([p, content]) => ({ path: p, content })),
    manifest: {
      versions: ["v4.8.0"],
      routes: [
        { title: "Home", path: "./README.md" },
        { title: "Requirements", path: "./requirements.md" },
        {
          title: "Install",
          path: "./install.md",
          children: [
            { title: "npm", path: "./npm.md" },
            { title: "Helm", path: "./helm.md" },
          ],
        },
        {
          title: "Usage",
          path: "./guide.md",
          children: [{ title: "Termux", path: "./termux.md" }],
        },
        { title: "Collaboration", path: "./collaboration.md" },
        { title: "FAQ", path: "./FAQ.md" },
        {
          title: "Contributing",
          path: "./CONTRIBUTING.md",
          children: [{ title: "Maintenance", path: "./MAINTAINING.md" }],
        },
      ],
    },
    images: [],
    experiments: [],
  };
}

const CODE_SERVER_SELF_URLS = [
  "https://coder.com/docs/code-server/latest",
  "https://coder.com/docs/code-server/main",
  "https://coder.com/docs/code-server",
];

test("selfUrlPrefixes rewrites the source's own absolute URLs to its routes under baseUrl", async () => {
  await syncDocSource(flatSource(), {
    contentDir,
    publicDir,
    baseUrl: "/code-server",
    selfUrlPrefixes: CODE_SERVER_SELF_URLS,
  });
  const index = await read("index.md");
  assert.ok(index.includes("[requirements](/code-server/requirements)"));
  assert.ok(index.includes("[latest docs](/code-server)\n"));
  assert.ok((await read("install.md")).includes("[Helm](/code-server/helm)"));
  assert.ok(
    (await read("collaboration.md")).includes(
      "[config file](/code-server/FAQ#how-does-the-config-file-work)",
    ),
  );
  assert.ok((await read("MAINTAINING.md")).includes("docs](/code-server/CONTRIBUTING#test)"));
});

test("the sync drops a line of README badges from the page", async () => {
  await syncDocSource(flatSource(), { contentDir, publicDir, baseUrl: "/code-server" });
  const index = await read("index.md");
  assert.equal(index.includes("[![See latest]"), false);
  assert.ok(index.includes("[latest docs]"));
});

test("without selfUrlPrefixes a source's absolute URLs are left as written", async () => {
  await syncDocSource(flatSource(), { contentDir, publicDir, baseUrl: "/code-server" });
  assert.ok(
    (await read("index.md")).includes(
      "[requirements](https://coder.com/docs/code-server/latest/requirements)",
    ),
  );
});

test("a self URL naming no synced page fails the sync as an unmapped link", async () => {
  const bad = flatSource();
  const faq = bad.files.find((f) => f.path === "FAQ.md");
  assert.ok(faq);
  faq.content += "\nSee [old](https://coder.com/docs/code-server/latest/v3-migration).\n";
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir, selfUrlPrefixes: CODE_SERVER_SELF_URLS }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unmappedLinks, [
        { source: "FAQ.md", target: "https://coder.com/docs/code-server/latest/v3-migration" },
      ]);
      return true;
    },
  );
});

test("sourceLink sends the source's ../ links into its own repository", async () => {
  const blob = "https://github.com/coder/code-server/blob/910dcd28";
  await syncDocSource(flatSource(), {
    contentDir,
    publicDir,
    baseUrl: "/code-server",
    sourceLink: (repoRel) => `${blob}/${repoRel}`,
  });
  assert.ok((await read("helm.md")).includes(`[values.yaml](${blob}/ci/helm-chart/values.yaml)`));
  assert.ok((await read("CONTRIBUTING.md")).includes(`[test/unit](${blob}/test/unit)`));
});

test("extraReservedRoutes refuses a page or an asset at or under a reserved route", async () => {
  const bad = fixtureSource({
    "README.md": "# Home\n",
    "code-server/index.md": "# A page where the code-server docs go\n",
    "Code-Server/install.md": "# Install\n",
  });
  bad.images = [
    { path: "/code-server/llms.txt", sourcePath: imageSrc },
    { path: "/images/code-server.png", sourcePath: imageSrc },
  ];
  await assert.rejects(
    () => syncDocSource(bad, { contentDir, publicDir, extraReservedRoutes: ["code-server"] }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(
        err.issues.reservedPaths.map((p) => p.path),
        ["code-server", "Code-Server/install", "code-server/llms.txt"],
      );
      return true;
    },
  );
});

test("extraReservedRoutes reserves single output files such as another source's llms.txt", async () => {
  const bad = fixtureSource({ "README.md": "# Home\n" });
  bad.images = [
    { path: "/code-server/llms.txt", sourcePath: imageSrc },
    { path: "/code-server/llms-full.txt", sourcePath: imageSrc },
    { path: "/code-server/screenshot.png", sourcePath: imageSrc },
  ];
  const result = await syncDocSource(bad, {
    contentDir,
    publicDir,
    strict: false,
    extraReservedRoutes: ["code-server/llms.txt", "code-server/llms-full.txt"],
  });
  assert.deepEqual(
    result.issues.reservedPaths.map((p) => p.path),
    ["code-server/llms.txt", "code-server/llms-full.txt"],
  );
  assert.equal(result.imagesCopied, 1);
});

// The sidebar Fumadocs builds from the synced tree, as {name, url, children}.
async function syncedSidebar(): Promise<unknown[]> {
  const { loader } = await import("fumadocs-core/source");
  const { readdir } = await import("node:fs/promises");
  const files = [];
  for (const rel of (await readdir(contentDir, { recursive: true })).sort()) {
    const posixRel = rel.split(path.sep).join("/");
    if (posixRel.endsWith(".md")) {
      const title = /^title: "(.*)"$/m.exec(await read(posixRel))?.[1] ?? "";
      files.push({ type: "page" as const, path: posixRel, data: { title } });
    } else if (posixRel.endsWith("meta.json")) {
      files.push({ type: "meta" as const, path: posixRel, data: JSON.parse(await read(posixRel)) });
    }
  }
  const tree = loader({ baseUrl: "/code-server", source: { files } }).pageTree;
  type Node = (typeof tree.children)[number];
  const shape = (node: Node): unknown =>
    node.type === "folder"
      ? { folder: node.name, index: node.index?.url, children: node.children.map(shape) }
      : node.type === "page"
        ? node.url
        : node.type;
  return tree.children.map(shape);
}

test("nestFromManifest builds the sidebar of a flat folder from the manifest's nesting", async () => {
  const result = await syncDocSource(flatSource(), {
    contentDir,
    publicDir,
    baseUrl: "/code-server",
    nestFromManifest: true,
  });
  assert.deepEqual(await syncedSidebar(), [
    "/code-server",
    "/code-server/requirements",
    {
      folder: "Install",
      index: "/code-server/install",
      children: ["/code-server/npm", "/code-server/helm"],
    },
    { folder: "Usage", index: "/code-server/guide", children: ["/code-server/termux"] },
    "/code-server/collaboration",
    "/code-server/FAQ",
    {
      folder: "Contributing",
      index: "/code-server/CONTRIBUTING",
      children: ["/code-server/MAINTAINING"],
    },
  ]);
  // URLs stay flat: nesting changes the sidebar, never a route.
  assert.deepEqual(result.pages.toSorted(), [
    "",
    "CONTRIBUTING",
    "FAQ",
    "MAINTAINING",
    "collaboration",
    "guide",
    "helm",
    "install",
    "npm",
    "requirements",
    "termux",
  ]);
});

test("nestFromManifest lists a grouping node's children in its place", async () => {
  const grouped = flatSource();
  grouped.manifest.routes = [
    { title: "Home", path: "./README.md" },
    { title: "Setup", children: [{ title: "npm", path: "./npm.md" }] },
  ];
  await syncDocSource(grouped, {
    contentDir,
    publicDir,
    baseUrl: "/code-server",
    nestFromManifest: true,
  });
  assert.deepEqual(await syncedSidebar(), ["/code-server", "/code-server/npm"]);
});

test("without nestFromManifest a flat folder's sidebar is one flat list", async () => {
  await syncDocSource(flatSource(), { contentDir, publicDir, baseUrl: "/code-server" });
  const sidebar = await syncedSidebar();
  assert.equal(sidebar.length, 11);
  assert.ok(sidebar.every((item) => typeof item === "string"));
});

test("nestFromManifest refuses a corpus that has subdirectories", async () => {
  await assert.rejects(
    () => syncDocSource(source(), { contentDir, publicDir, nestFromManifest: true }),
    /nestFromManifest needs a flat docs folder.*admin\/index\.md/,
  );
});
