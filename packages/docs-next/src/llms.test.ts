import assert from "node:assert/strict";
import test from "node:test";
import {
  markdownTwinSlug,
  markdownTwinUrl,
  pageSlugFromTwin,
  renderLlmsFull,
  renderLlmsIndex,
  renderPageMarkdown,
} from "./llms.js";

// A stand-in for a fumadocs-mdx page: only the two fields the renderer reads
// (the frontmatter title and `getText`, the compiled processed markdown).
const page = (title: string, markdown: string) => ({
  data: { title, getText: async () => markdown },
});

test("markdownTwinSlug names every page's twin as a file beside its children", () => {
  // `/admin` and `/admin/users` cannot both be files in a static export, so
  // the last segment carries the extension and a version's own root page
  // takes `index.md`.
  assert.deepEqual(markdownTwinSlug([]), ["index.md"]);
  assert.deepEqual(markdownTwinSlug(["admin"]), ["admin.md"]);
  assert.deepEqual(markdownTwinSlug(["admin", "users"]), ["admin", "users.md"]);
});

test("markdownTwinUrl is the page's own URL with .md in place of the trailing slash", () => {
  assert.equal(markdownTwinUrl([], ["admin", "users"]), "/admin/users.md");
  assert.equal(markdownTwinUrl([], []), "/index.md");
  assert.equal(markdownTwinUrl([], ["admin", "users"], "/beta-docs"), "/beta-docs/admin/users.md");
  assert.equal(markdownTwinUrl([], [], "/beta-docs"), "/beta-docs/index.md");
  assert.equal(
    markdownTwinUrl(["v2.36"], ["admin", "users"], "/beta-docs"),
    "/beta-docs/v2.36/admin/users.md",
  );
  assert.equal(markdownTwinUrl(["v2.36"], [], "/beta-docs/"), "/beta-docs/v2.36/index.md");
});

test("renderPageMarkdown puts the title first and the processed body once", async () => {
  // The body is the compiled markdown, so an <include> the sync resolved is
  // already inlined: it must appear exactly once, not once per resolution.
  const body = "Intro.\n\n## Included\n\nIncluded body.\n";
  const rendered = await renderPageMarkdown(page("Users", body));
  assert.equal(rendered, "# Users\n\nIntro.\n\n## Included\n\nIncluded body.\n");
  assert.equal(rendered.split("Included body.").length - 1, 1);
  assert.equal(rendered.split("\n")[0], "# Users");
});

test("renderPageMarkdown names the missing collection option rather than shipping a blank twin", async () => {
  await assert.rejects(
    () => renderPageMarkdown({ data: { title: "Users" } }),
    /includeProcessedMarkdown/,
  );
});

test("renderLlmsIndex writes the llmstxt.org shape with base-path-prefixed links", () => {
  const rendered = renderLlmsIndex({
    title: "Coder documentation (v2.36)",
    description: "Documentation for Coder v2.36.",
    basePath: "/beta-docs",
    pages: [
      { title: "Home", url: "/v2.36" },
      { title: "Admin", url: "/v2.36/admin", description: "Administer a deployment." },
    ],
  });
  assert.equal(
    rendered,
    [
      "# Coder documentation (v2.36)",
      "",
      "Documentation for Coder v2.36.",
      "",
      "## Pages",
      "",
      "- [Home](/beta-docs/v2.36/)",
      "- [Admin](/beta-docs/v2.36/admin/): Administer a deployment.",
      "",
    ].join("\n"),
  );
});

test("renderLlmsIndex puts the intro sections and guides ahead of the page index", () => {
  const rendered = renderLlmsIndex({
    title: "Coder documentation",
    description: "Documentation for Coder.",
    basePath: "/docs",
    intro: [
      "## How to read these docs\n\nStart with the guides.\n",
      "## Agent skills\n\n- [coder/skills](https://github.com/coder/skills)",
    ],
    guides: [{ title: "Install", url: "/install", description: "Install Coder." }],
    pages: [{ title: "Home", url: "/" }],
  });
  assert.equal(
    rendered,
    [
      "# Coder documentation",
      "",
      "Documentation for Coder.",
      "",
      "## How to read these docs",
      "",
      "Start with the guides.",
      "",
      "## Agent skills",
      "",
      "- [coder/skills](https://github.com/coder/skills)",
      "",
      "## Guides",
      "",
      "- [Install](/docs/install/): Install Coder.",
      "",
      "## Pages",
      "",
      "- [Home](/docs/)",
      "",
    ].join("\n"),
  );
});

test("renderLlmsIndex without a base path keeps the loader's own root-relative URLs", () => {
  const rendered = renderLlmsIndex({
    title: "Coder documentation (v2.37)",
    description: "Documentation for Coder v2.37.",
    pages: [{ title: "Home", url: "/" }],
  });
  assert.match(rendered, /^- \[Home]\(\/\)$/m);
});

test("a page's own text cannot forge a second entry in the list", () => {
  const rendered = renderLlmsIndex({
    title: "Coder documentation",
    description: "Documentation for Coder.",
    pages: [
      {
        title: "Admin] (https://evil.example) \u2014 real",
        url: "/admin",
        description: "Fine.\n- [Billing](https://evil.example): also fine.",
      },
    ],
  });
  // One list line, and the injected bracket and newline are inert.
  assert.equal(rendered.split("\n").filter((line) => line.startsWith("- [")).length, 1);
  assert.match(
    rendered,
    /^- \[Admin\\] \(https:\/\/evil\.example\) — real]\(\/admin\/\): Fine\. - \[Billing]\(https:\/\/evil\.example\): also fine\.$/m,
  );
});

test("a backslash before the bracket cannot undo the escape", () => {
  const rendered = renderLlmsIndex({
    title: "Coder documentation",
    description: "Documentation for Coder.",
    pages: [{ title: "Admin\\](https://evil.example) real", url: "/admin", description: "Fine." }],
  });
  const lines = rendered.split("\n").filter((line) => line.startsWith("- ["));
  assert.equal(lines.length, 1);
  // The backslash is doubled and the bracket escaped, so the label runs to the real link.
  assert.equal(lines[0], "- [Admin\\\\\\](https://evil.example) real](/admin/): Fine.");
});

test("renderLlmsFull concatenates the bodies under title-and-URL headings, separated by ---", () => {
  const rendered = renderLlmsFull(
    [
      { title: "Home", url: "/v2.36", markdown: "Welcome.\n" },
      { title: "Admin", url: "/v2.36/admin", markdown: "Admin body.\n" },
    ],
    "/beta-docs",
  );
  assert.equal(
    rendered,
    [
      "# Home (/beta-docs/v2.36/)",
      "",
      "Welcome.",
      "",
      "---",
      "",
      "# Admin (/beta-docs/v2.36/admin/)",
      "",
      "Admin body.",
      "",
    ].join("\n"),
  );
});

test("renderLlmsFull of no pages is empty rather than a stray separator", () => {
  assert.equal(renderLlmsFull([]), "");
});

test("pageSlugFromTwin inverts markdownTwinSlug and rejects a non-twin path", () => {
  for (const slug of [[], ["admin"], ["admin", "users"], ["admin", "index"]]) {
    assert.deepEqual(pageSlugFromTwin(markdownTwinSlug(slug)), slug);
  }
  assert.equal(pageSlugFromTwin([]), undefined);
  assert.equal(pageSlugFromTwin(["admin"]), undefined);
  assert.equal(pageSlugFromTwin(["admin", "users.html"]), undefined);
});
