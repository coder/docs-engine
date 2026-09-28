import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { renderToFragment } from "../test/dom.js";
import { INLINE_TOC_OPEN_LIMIT, InlineToc } from "./inline-toc.js";

const heading = (title: string, depth = 2) => ({
  title,
  url: `#${title.toLowerCase().replace(/\s+/g, "-")}`,
  depth,
});

test("a short list is an open, non-sticky details block under the title, hidden from xl up", () => {
  const root = renderToFragment(
    <InlineToc items={[heading("Roles"), heading("Groups", 3), heading("Next steps")]} />,
  );
  assert.equal(root.childElementCount, 1);
  const details = root.firstElementChild;
  assert.equal(details?.tagName, "DETAILS");
  assert.equal(details.getAttribute("data-inline-toc"), "");
  assert.equal(details.getAttribute("open"), "");
  assert.ok(details.classList.contains("xl:hidden"));
  const allClasses = [...details.querySelectorAll("[class]"), details].flatMap((el) => [
    ...el.classList,
  ]);
  assert.ok(
    !allClasses.some((c) => /(^|:)(sticky|fixed)$/.test(c)),
    "the list scrolls with the page",
  );
  assert.ok(
    details.querySelector("summary")?.textContent?.includes("On this page"),
    "labelled like the desktop TOC",
  );
  // One entry per heading, in order, linking to the heading's anchor.
  const links = [...details.querySelectorAll("a")];
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    ["#roles", "#groups", "#next-steps"],
  );
  // A deeper heading steps its text in past the shallowest level's padding;
  // the border every entry carries stays put.
  const [roles, groups] = links;
  assert.ok(roles?.classList.contains("border-s"));
  assert.ok(roles?.classList.contains("ps-3"));
  assert.ok(groups?.classList.contains("border-s"));
  assert.ok(groups?.classList.contains("ps-6"));
  assert.equal(details.querySelector("[style]"), null);
  assert.equal(details.querySelector("script"), null);
});

test("a long list starts collapsed", () => {
  const long = Array.from({ length: INLINE_TOC_OPEN_LIMIT + 1 }, (_, i) => heading(`Step ${i}`));
  const collapsed = renderToFragment(<InlineToc items={long} />);
  assert.equal(collapsed.querySelector("details")?.getAttribute("open"), null);
  const atLimit = long.slice(0, INLINE_TOC_OPEN_LIMIT);
  const open = renderToFragment(<InlineToc items={atLimit} />);
  assert.equal(open.querySelector("details")?.getAttribute("open"), "");
});

test("a page without headings gets no list at all", () => {
  assert.equal(renderToStaticMarkup(<InlineToc items={[]} />), "");
});

test("indentation is relative to the shallowest heading, so h3-only pages start flush", () => {
  const root = renderToFragment(
    <InlineToc items={[heading("Only", 3), heading("Deeper", 4), heading("Deepest", 6)]} />,
  );
  const byHref = (href: string) => root.querySelector(`a[href="${href}"]`);
  assert.ok(byHref("#only")?.classList.contains("ps-3"));
  assert.ok(byHref("#deeper")?.classList.contains("ps-6"));
  assert.ok(byHref("#deepest")?.classList.contains("ps-12"));
});

test("the list's links sit in an On this page navigation inside the details", () => {
  const root = renderToFragment(<InlineToc items={[heading("Roles"), heading("Next steps")]} />);
  const navs = root.querySelectorAll("nav");
  assert.equal(navs.length, 1);
  assert.equal(navs[0]?.getAttribute("aria-label"), "On this page");
  assert.equal(navs[0]?.parentElement?.tagName, "DETAILS");
  assert.deepEqual(
    [...(navs[0]?.querySelectorAll("a") ?? [])].map((a) => a.getAttribute("href")),
    ["#roles", "#next-steps"],
  );
});
