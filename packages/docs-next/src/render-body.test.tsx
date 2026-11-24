import assert from "node:assert/strict";
import test from "node:test";
import { renderToFragment } from "../test/dom.js";
import { docsSource, pageFile } from "../test/source.js";
import { resolveBody } from "./render-body.js";

const source = docsSource([pageFile("reference/api/index.md"), pageFile("reference/api/users.md")]);
const data: { toc: { title: string; url: string; depth: number }[]; full?: boolean } = {
  toc: [{ title: "Quickstart", url: "#quickstart", depth: 2 }],
};

test("headings a hook renders after the body join the end of the page's TOC", async () => {
  const { body, data: out } = await resolveBody(
    async ({ hrefFor }) => ({
      after: <h2 id="users">{hrefFor("reference/api/users")}</h2>,
      toc: [{ title: "Users", url: "#users", depth: 2 }],
    }),
    source,
    undefined,
    ["reference", "api"],
    "/beta-docs",
    <p>markdown</p>,
    data,
  );
  assert.deepEqual(
    out.toc.map((item) => item.url),
    ["#quickstart", "#users"],
  );
  assert.equal(out.full, undefined);
  const page = renderToFragment(body);
  assert.equal(page.querySelector("p")?.textContent, "markdown");
  assert.equal(page.querySelector("h2")?.textContent, "/beta-docs/reference/api/users/");
});

test("a page no hook touches keeps its own data", async () => {
  const result = await resolveBody(
    async () => undefined,
    source,
    undefined,
    ["reference", "api"],
    undefined,
    <p>markdown</p>,
    data,
  );
  assert.equal(result.data, data);
});
