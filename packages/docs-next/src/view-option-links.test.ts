import assert from "node:assert/strict";
import test from "node:test";
import { pageUrlFrom, viewOptionLinks } from "./view-option-links.js";

const PAGE_URL = "https://coder.com/beta-docs/@2.36/admin/users/";
const TWIN_URL = "https://coder.com/beta-docs/@2.36/admin/users.md";
const MARKDOWN_URL = "/beta-docs/@2.36/admin/users.md";

const linksFor = (githubUrl?: string) =>
  viewOptionLinks({ pageUrl: PAGE_URL, markdownUrl: MARKDOWN_URL, githubUrl });

const hrefOf = (title: string, githubUrl?: string) =>
  linksFor(githubUrl).find((link) => link.title === title)?.href;

test("the page URL drops the query string and the fragment", () => {
  assert.equal(
    pageUrlFrom("https://coder.com/beta-docs/@2.36/admin/users/?q=secret#roles"),
    "https://coder.com/beta-docs/@2.36/admin/users/",
  );
  assert.equal(pageUrlFrom(PAGE_URL), PAGE_URL);
});

test("every assistant prompt names the page's Markdown twin at its full URL, base path included", () => {
  // The twin is the clean text an assistant should read, and the base path is
  // the whole point: a URL without it fetches a path the router resolves to
  // nothing.
  const expected = `Read ${TWIN_URL}, I want to ask questions about it.`;
  for (const link of linksFor()) {
    if (link.title === "View as Markdown") continue;
    const params = new URL(link.href).searchParams;
    const sent = params.get("q") ?? params.get("prompt") ?? params.get("text");
    assert.equal(sent, expected, `${link.title} carries the twin's URL`);
  }
});

test("the prompt is percent-encoded into each assistant's own query parameter", () => {
  const prompt = `Read ${TWIN_URL}, I want to ask questions about it.`;
  const encoded = encodeURIComponent(prompt).replace(/%20/g, "+");
  assert.equal(hrefOf("Open in Scira AI"), `https://scira.ai/?q=${encoded}`);
  assert.equal(hrefOf("Open in ChatGPT"), `https://chatgpt.com/?prompt=${encoded}&hints=search`);
  assert.equal(hrefOf("Open in Claude"), `https://claude.ai/new?q=${encoded}`);
  assert.equal(hrefOf("Open in Cursor"), `https://cursor.com/link/prompt?text=${encoded}`);
});

test("the markdown item resolves the root-relative twin against the page", () => {
  assert.equal(hrefOf("View as Markdown"), "https://coder.com/beta-docs/@2.36/admin/users.md");
});

test("the GitHub item appears only when the page has a source URL", () => {
  assert.deepEqual(
    linksFor().map((link) => link.title),
    ["View as Markdown", "Open in Scira AI", "Open in ChatGPT", "Open in Claude", "Open in Cursor"],
  );
  const source = "https://github.com/coder/coder/blob/v2.36.4/docs/admin/users.md";
  const withSource = linksFor(source);
  assert.equal(withSource.at(-1)?.title, "Open in GitHub");
  assert.equal(hrefOf("Open in GitHub", source), source);
});

test("only the markdown twin stays inside the docs; every other item is marked external", () => {
  const links = viewOptionLinks({
    pageUrl: PAGE_URL,
    markdownUrl: "/beta-docs/admin/users.md",
    githubUrl: "https://github.com/coder/coder/blob/main/docs/admin/users.md",
  });
  assert.deepEqual(
    links.map((link) => [link.title, link.external]),
    [
      ["View as Markdown", false],
      ["Open in Scira AI", true],
      ["Open in ChatGPT", true],
      ["Open in Claude", true],
      ["Open in Cursor", true],
      ["Open in GitHub", true],
    ],
  );
});
