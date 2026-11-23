import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import type { DocSource } from "@coder/docs-config";
import { createCoderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { createProcessor } from "@mdx-js/mdx";
import { remarkLLMs } from "fumadocs-core/mdx-plugins/remark-llms";
import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { DocSyncError, syncDocSource } from "./sync.js";

let dir: string;
let contentDir: string;
let publicDir: string;
let imageSrc: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "docs-sync-includes-"));
  contentDir = path.join(dir, "content", "docs");
  publicDir = path.join(dir, "public");
  imageSrc = path.join(dir, "logo.svg");
  await writeFile(imageSrc, "<svg/>");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const read = (rel: string) => readFile(path.join(contentDir, rel), "utf8");

// Two install pages share one fragment kept outside the manifest, the way the
// per-OS install steps would.
function source(fragment: string, extra: Record<string, string> = {}): DocSource {
  return {
    files: [
      { path: "README.md", content: "# Home\n\nWelcome.\n" },
      {
        path: "install/linux.md",
        content:
          "# Install on Linux\n\nIntro.\n\n<include>../_includes/install-cli.md</include>\n\nDone.\n",
      },
      {
        path: "install/macos.md",
        content:
          "# Install on macOS\n\n1. Open a terminal.\n\n   <include>../_includes/install-cli.md</include>\n",
      },
      { path: "reference/cli/index.md", content: "# CLI\n\nFlags.\n" },
      { path: "_includes/install-cli.md", content: fragment },
      ...Object.entries(extra).map(([p, content]) => ({ path: p, content })),
    ],
    manifest: {
      versions: ["main"],
      routes: [
        { title: "Home", path: "./README.md" },
        {
          title: "Install",
          path: "./install/linux.md",
          children: [{ title: "macOS", path: "./install/macos.md" }],
        },
        { title: "CLI", path: "./reference/cli/index.md" },
      ],
    },
    images: [{ path: "/images/logo.svg", sourcePath: imageSrc }],
    experiments: [],
  };
}

const FRAGMENT =
  "## Install the CLI\n\nSee the [CLI reference](../reference/cli/index.md#flags).\n\n![logo](../images/logo.svg)\n\n```sh\ncurl -L https://coder.com/install.sh | sh\n```\n";

test("an include is expanded into every page that uses it, with links and images rewritten", async () => {
  const result = await syncDocSource(source(FRAGMENT), {
    contentDir,
    publicDir,
    sourceLink: (repoRel) => `https://github.com/coder/coder/blob/main/${repoRel}`,
  });
  assert.deepEqual(result.issues.unresolvedIncludes, []);

  const linux = await read("install/linux.md");
  assert.match(linux, /^## Install the CLI$/m);
  assert.match(linux, /\[CLI reference\]\(\/reference\/cli#flags\)/);
  assert.match(linux, /!\[logo\]\(\/images\/logo\.svg\)/);
  assert.match(linux, /curl -L https:\/\/coder\.com\/install\.sh/);
  assert.doesNotMatch(linux, /<include/);
  // Edit this page still opens the page the author edits, not the fragment.
  assert.match(
    linux,
    /^source_url: "https:\/\/github\.com\/coder\/coder\/blob\/main\/docs\/install\/linux\.md"$/m,
  );

  // Inside a list item the fragment is indented with its include line.
  const macos = await read("install/macos.md");
  assert.match(macos, /^ {3}## Install the CLI$/m);
  assert.match(macos, /^ {3}```sh$/m);

  // The fragment is not in the manifest, so it is never a page of its own.
  await assert.rejects(() => stat(path.join(contentDir, "_includes")));
  assert.equal(result.pages.includes("_includes/install-cli"), false);
});

test("strict mode fails on an include of a missing file, naming the page and line", async () => {
  const src = source(FRAGMENT, {
    "install/windows.md": "# Windows\n\n<include>../_includes/nope.md</include>\n",
  });
  src.manifest.routes.push({ title: "Windows", path: "./install/windows.md" });
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.match(
        err.message,
        /install\/windows\.md:3 <include>\.\.\/_includes\/nope\.md<\/include>: no such file in docs\/: _includes\/nope\.md/,
      );
      return true;
    },
  );
});

test("strict mode fails when a long include indent would push a page past the byte budget", async () => {
  const rows = Array.from({ length: 5_000 }, (_, i) => `| \`--flag-${i}\` | Sets option ${i}. |`);
  const src = source(FRAGMENT, {
    "reference/cli/flags.md": `# Flags\n\n1. All flags:\n\n${" ".repeat(2_000)}<include>../../_includes/flags.md</include>\n`,
    "_includes/flags.md": `${rows.join("\n")}\n`,
  });
  src.manifest.routes.push({ title: "Flags", path: "./reference/cli/flags.md" });
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.match(
        err.message,
        /reference\/cli\/flags\.md:5 <include>\.\.\/\.\.\/_includes\/flags\.md<\/include>: expanded page exceeds \d+ bytes/,
      );
      return true;
    },
  );
});

test("lenient mode reports a cycle, blanks the include, and still writes the page", async () => {
  const result = await syncDocSource(source("Step one.\n\n<include>install-cli.md</include>\n"), {
    contentDir,
    publicDir,
    strict: false,
  });
  assert.deepEqual(result.issues.unresolvedIncludes, [
    {
      source: "_includes/install-cli.md",
      line: 3,
      target: "install-cli.md",
      reason:
        "include cycle: install/linux.md -> _includes/install-cli.md -> _includes/install-cli.md",
      via: "install/linux.md",
    },
    {
      source: "_includes/install-cli.md",
      line: 3,
      target: "install-cli.md",
      reason:
        "include cycle: install/macos.md -> _includes/install-cli.md -> _includes/install-cli.md",
      via: "install/macos.md",
    },
  ]);
  const linux = await read("install/linux.md");
  assert.match(linux, /Step one\./);
  assert.doesNotMatch(linux, /<include/);
});

test("a defect inside a fragment is reported at the fragment's line, via the page", async () => {
  await assert.rejects(
    () => syncDocSource(source("Fine.\n\n<!-- never closed\n"), { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unclosedComments, [
        { source: "_includes/install-cli.md", line: 3, via: "install/linux.md" },
        { source: "_includes/install-cli.md", line: 3, via: "install/macos.md" },
      ]);
      assert.match(err.message, /_includes\/install-cli\.md:3 \(included by install\/linux\.md\)/);
      return true;
    },
  );
});

test("a page's own issue lines stay in its own coordinates after an include above them", async () => {
  const src = source("one\ntwo\nthree\n");
  src.files[1] = {
    path: "install/linux.md",
    content:
      "# Linux\n\n<include>../_includes/install-cli.md</include>\n\n[gone](./gone.md)\n\n<!-- open\n",
  };
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unclosedComments, [{ source: "install/linux.md", line: 7 }]);
      return true;
    },
  );
});

test("a broken link inside a fragment is reported against the page that publishes it", async () => {
  const result = await syncDocSource(source("[old](../install/gone.md)\n"), {
    contentDir,
    publicDir,
    strict: false,
  });
  assert.deepEqual(result.issues.unmappedLinks, [
    { source: "install/linux.md", target: "install/gone.md" },
    { source: "install/macos.md", target: "install/gone.md" },
  ]);
});

test("a data-feature marker inside a fragment is validated like the page's own", async () => {
  const src = source('<div data-feature="nope">\n\nBeta.\n\n</div>\n');
  src.experiments = [{ id: "alpha", displayName: "Alpha", description: "", safe: true }];
  await assert.rejects(
    () => syncDocSource(src, { contentDir, publicDir }),
    (err: unknown) => {
      assert.ok(err instanceof DocSyncError);
      assert.deepEqual(err.issues.unknownExperiments[0], {
        source: "_includes/install-cli.md",
        line: 1,
        flag: "nope",
        via: "install/linux.md",
      });
      return true;
    },
  );
});

// The string fumadocs-mdx keeps as `getText("processed")`: the body of a
// page's Markdown twin and of its section in llms-full.txt.
async function processedSnapshot(md: string): Promise<string> {
  const resolved = await applyMdxPreset(createCoderMdxOptions({ replaceSource }))("bundler");
  const processor = createProcessor({
    ...resolved,
    remarkPlugins: [...(resolved.remarkPlugins ?? []), [remarkLLMs, { _data: true }]],
    format: "md",
  });
  const body = md.replace(/^---\n[\s\S]*?\n---\n/, "");
  const file = await processor.process({ value: body, path: "page.md", data: { frontmatter: {} } });
  return String(file.data.markdown ?? "");
}

test("e2e: the included content is in the page's Markdown twin and llms-full.txt text", async () => {
  await syncDocSource(source(FRAGMENT), { contentDir, publicDir });
  const twin = await processedSnapshot(await read("install/linux.md"));
  assert.match(twin, /Intro\./);
  assert.match(twin, /## Install the CLI/);
  assert.match(twin, /\[CLI reference\]\(\/reference\/cli#flags\)/);
  assert.match(twin, /curl -L https:\/\/coder\.com\/install\.sh \| sh/);
  assert.match(twin, /Done\./);
  assert.doesNotMatch(twin, /include/);
});

function dated(dates: Record<string, string>): DocSource {
  return { ...source(FRAGMENT), lastModified: new Map(Object.entries(dates)) };
}

test("a page's date is the newest of its own file and every file it includes", async () => {
  const result = await syncDocSource(
    dated({
      "README.md": "2026-01-01T00:00:00Z",
      "install/linux.md": "2026-02-01T00:00:00Z",
      "install/macos.md": "2026-04-01T08:00:00+02:00",
      "reference/cli/index.md": "2026-01-02T00:00:00Z",
      // The fragment is newer than linux.md but older than macos.md: 2026-04-01T06:00Z.
      "_includes/install-cli.md": "2026-03-31T23:30:00-06:00",
    }),
    { contentDir, publicDir },
  );
  assert.deepEqual(result.lastModified, {
    "": "2026-01-01T00:00:00Z",
    "install/linux": "2026-03-31T23:30:00-06:00",
    "install/macos": "2026-04-01T08:00:00+02:00",
    "reference/cli": "2026-01-02T00:00:00Z",
  });
});

test("a page with any undated source, or a source with no dates at all, gets no date", async () => {
  const partial = await syncDocSource(
    dated({
      "README.md": "2026-01-01T00:00:00Z",
      "install/linux.md": "2026-02-01T00:00:00Z",
      "install/macos.md": "2026-02-01T00:00:00Z",
    }),
    { contentDir, publicDir },
  );
  assert.deepEqual(partial.lastModified, { "": "2026-01-01T00:00:00Z" });

  const undated = await syncDocSource(source(FRAGMENT), { contentDir, publicDir });
  assert.deepEqual(undated.lastModified, {});
});
