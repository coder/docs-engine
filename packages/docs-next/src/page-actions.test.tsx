import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { DropdownCaret, ExternalLinkMark } from "@coder/docs-ui";
import { FrameworkProvider } from "fumadocs-core/framework";
import { MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page";
import { type ReactElement, act } from "react";
import { createRoot } from "react-dom/client";
import { renderToFragment } from "../test/dom.js";
import { PageActions } from "./page-actions.js";
import { ViewOptions } from "./view-options.js";

type ActionProps = { markdownUrl?: string; githubUrl?: string };
type Row = ReactElement<{ className?: string; children: ReactElement<ActionProps>[] }>;

const MARKDOWN_URL = "/beta-docs/@2.36/admin/users.md";

// fumadocs' copy button reads the current pathname through `fumadocs-core`'s
// framework context, which a real page gets from the Next `RootProvider` in
// `DocsProvider`. This test renders the row on its own, so it supplies the
// context itself rather than standing up the whole shell.
const withFrameworkElement = (children: ReactElement) => (
  <FrameworkProvider
    usePathname={() => "/@2.36/admin/users"}
    useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
    useParams={() => ({})}
  >
    {children}
  </FrameworkProvider>
);

test("the row renders both actions with the page's markdown URL", () => {
  const row = PageActions({ markdownUrl: MARKDOWN_URL }) as Row;
  assert.equal(row.type, "div");
  const [copy, view] = row.props.children;
  assert.equal(copy?.type, MarkdownCopyButton);
  assert.equal(copy?.props.markdownUrl, MARKDOWN_URL);
  assert.equal(view?.type, ViewOptions);
  assert.equal(view?.props.markdownUrl, MARKDOWN_URL);
});

test("githubUrl is omitted when the page has no source link and forwarded when it does", () => {
  const without = PageActions({ markdownUrl: MARKDOWN_URL }) as Row;
  assert.equal(without.props.children[1]?.props.githubUrl, undefined);
  const withLink = PageActions({
    markdownUrl: MARKDOWN_URL,
    githubUrl: "https://github.com/coder/coder/blob/v2.36.4/docs/admin/users.md",
  }) as Row;
  assert.equal(
    withLink.props.children[1]?.props.githubUrl,
    "https://github.com/coder/coder/blob/v2.36.4/docs/admin/users.md",
  );
});

test("viewOptions: false keeps Copy Markdown and drops the Open dropdown", () => {
  const row = PageActions({ markdownUrl: MARKDOWN_URL, options: { viewOptions: false } }) as Row;
  const [copy, view] = row.props.children;
  assert.equal(copy?.type, MarkdownCopyButton);
  // Air-gapped installs keep the copy button; "Open in <assistant>" links to
  // the public internet are useless there.
  assert.equal(view, undefined);
});

test("pageActions: false renders no row at all", () => {
  assert.equal(PageActions({ markdownUrl: MARKDOWN_URL, options: false }), null);
});

test("the rendered row carries both buttons and no inline script or style", () => {
  const root = renderToFragment(
    withFrameworkElement(PageActions({ markdownUrl: MARKDOWN_URL }) as ReactElement),
  );
  const buttons = [...root.querySelectorAll("button")].map((button) => button.textContent);
  assert.deepEqual(buttons, ["Copy Markdown", "Open"]);
  assert.equal(root.querySelector("script"), null);
  assert.equal(root.querySelector("[style]"), null);
});

test("the server render emits no assistant link, so nothing depends on an origin", () => {
  // The URLs come from `window.location` in an effect; a server render has no
  // location and must not guess one.
  const root = renderToFragment(
    withFrameworkElement(PageActions({ markdownUrl: MARKDOWN_URL }) as ReactElement),
  );
  assert.equal(
    root.querySelector("a"),
    null,
    "no link renders without JS resolving window.location",
  );
});

function pathsOf(root: ParentNode): (string | null)[] {
  return [...root.querySelectorAll("path")].map((path) => path.getAttribute("d"));
}

test("the Open trigger carries the shared dropdown caret, so it reads as a dropdown", () => {
  const root = renderToFragment(<ViewOptions markdownUrl="/beta-docs/admin/users.md" />);
  const trigger = root.querySelector("button");
  assert.ok(trigger, "the trigger renders");
  assert.equal(trigger.textContent, "Open");
  // Radix supplies the semantics (`aria-haspopup`, `aria-expanded`); the caret
  // is the visual half of the same statement and stays out of the a11y tree.
  assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  const svgs = trigger.querySelectorAll("svg");
  assert.equal(svgs.length, 1, "exactly one glyph on the trigger");
  assert.equal(svgs[0]?.getAttribute("aria-hidden"), "true", "the caret is decorative");
  // The shared caret, not a second one drawn here. Not the version
  // switcher's glyph either: that control opens in two directions and draws
  // a two-direction caret from the same family.
  assert.deepEqual(pathsOf(trigger), pathsOf(renderToFragment(<DropdownCaret />)));
  assert.equal(root.querySelector("[style]"), null);
  assert.equal(root.querySelector("script"), null);
});

// The dropdown's items render into a Radix portal, which emits nothing under
// renderToStaticMarkup. Mounted in a DOM (set up by test/jsdom-setup.mjs) and
// opened, they land in document.body, so the real wiring is assertable: the
// page URL the component reads from `window.location`, the links built from
// it, and the mark on the ones that leave the docs.

const PAGE_PATH = "/beta-docs/@2.36/admin/users/";
const PAGE_URL = `https://coder.com${PAGE_PATH}`;
const GITHUB_URL = "https://github.com/coder/coder/blob/v2.36.4/docs/admin/users.md";

async function openDropdown(t: TestContext): Promise<HTMLAnchorElement[]> {
  // The jsdom origin is coder.com; this puts the "reader" on a real docs page
  // under the base path, which is what the prompts have to name.
  window.history.replaceState(null, "", PAGE_PATH);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
  await act(async () => {
    root.render(<ViewOptions markdownUrl={MARKDOWN_URL} githubUrl={GITHUB_URL} />);
  });
  const trigger = container.querySelector("button");
  assert.ok(trigger, "the trigger is always in the DOM");
  await act(async () => {
    trigger.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  return [
    ...document.body.querySelectorAll<HTMLAnchorElement>("[data-radix-popper-content-wrapper] a"),
  ];
}

test("opening the dropdown lists every item, addressed at the page the reader is on", async (t) => {
  const items = await openDropdown(t);
  // The assistants are handed the Markdown twin, resolved against the page.
  const prompt = `Read ${new URL(MARKDOWN_URL, PAGE_URL).href}, I want to ask questions about it.`;
  const encoded = encodeURIComponent(prompt).replace(/%20/g, "+");
  assert.deepEqual(
    items.map((item) => item.getAttribute("href")),
    [
      // The twin resolves against the page, so it keeps the base path.
      "https://coder.com/beta-docs/@2.36/admin/users.md",
      `https://scira.ai/?q=${encoded}`,
      `https://chatgpt.com/?prompt=${encoded}&hints=search`,
      `https://claude.ai/new?q=${encoded}`,
      `https://cursor.com/link/prompt?text=${encoded}`,
      GITHUB_URL,
    ],
  );
  for (const item of items) {
    assert.equal(item.getAttribute("target"), "_blank");
    assert.equal(item.getAttribute("rel"), "noreferrer noopener");
  }
});

test("only the five items that leave the docs carry the shared external mark", async (t) => {
  const items = await openDropdown(t);
  const marked = items.map((item) => item.querySelector("svg"));
  // The markdown twin stays inside the docs, so it gets no mark; everything
  // else does, and the mark says "leaves the docs" rather than "new tab" -
  // every item opens a new tab.
  assert.equal(marked[0], null, "the markdown twin carries no mark");
  const expected = pathsOf(renderToFragment(<ExternalLinkMark />));
  for (const mark of marked.slice(1)) {
    assert.ok(mark, "an item that leaves the docs carries a mark");
    assert.deepEqual(
      [...mark.querySelectorAll("path")].map((path) => path.getAttribute("d")),
      expected,
      "the mark is the shared glyph, not a second one drawn here",
    );
    assert.equal(mark.getAttribute("aria-hidden"), "true");
    const classes = (mark.getAttribute("class") ?? "").split(" ");
    // `ms-auto` pushes the mark to the row's trailing edge; `shrink-0` keeps a
    // wrapping label from taking the glyph's width and squashing it.
    assert.ok(classes.includes("ms-auto"), classes.join(" "));
    assert.ok(classes.includes("shrink-0"), classes.join(" "));
  }
});
