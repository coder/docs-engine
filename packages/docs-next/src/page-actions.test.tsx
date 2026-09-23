import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { DropdownCaret, ExternalLinkMark } from "@coder/docs-ui";
import { FrameworkProvider } from "fumadocs-core/framework";
import { type ReactNode, act } from "react";
import { createRoot } from "react-dom/client";
import { renderToFragment } from "../test/dom.js";
import { PageActions } from "./page-actions.js";
import { ViewOptions } from "./view-options.js";

const MARKDOWN_URL = "/beta-docs/@2.36/admin/users.md";
const PAGE_PATH = "/beta-docs/@2.36/admin/users/";
const PAGE_URL = `https://coder.com${PAGE_PATH}`;
const GITHUB_URL = "https://github.com/coder/coder/blob/v2.36.4/docs/admin/users.md";

// fumadocs' copy button reads the current pathname through `fumadocs-core`'s
// framework context, which a real page gets from the Next `RootProvider` in
// `DocsProvider`. These tests render the row on its own, so they supply the
// context themselves rather than standing up the whole shell.
const withFramework = (children: ReactNode) => (
  <FrameworkProvider
    usePathname={() => "/@2.36/admin/users"}
    useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} })}
    useParams={() => ({})}
  >
    {children}
  </FrameworkProvider>
);

const renderRow = (props: Parameters<typeof PageActions>[0]) =>
  renderToFragment(withFramework(<PageActions {...props} />));

const buttonLabels = (root: ParentNode) =>
  [...root.querySelectorAll("button")].map((button) => button.textContent?.trim());

test("the row renders Copy Markdown and the Open dropdown trigger", () => {
  const root = renderRow({ markdownUrl: MARKDOWN_URL });
  assert.deepEqual(buttonLabels(root), ["Copy Markdown", "Open"]);
});

test("Copy Markdown copies the page's markdown twin", async (t) => {
  const fetched: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: string) => {
    fetched.push(input);
    return new Response("# Users");
  });
  class ClipboardItemStub {
    constructor(readonly items: Record<string, Promise<string>>) {}
  }
  const copied: ClipboardItemStub[] = [];
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: ClipboardItemStub,
    configurable: true,
  });
  Object.defineProperty(navigator, "clipboard", {
    value: { write: async (items: ClipboardItemStub[]) => void copied.push(...items) },
    configurable: true,
  });
  const container = await mount(t, <PageActions markdownUrl={MARKDOWN_URL} />);
  const copy = [...container.querySelectorAll("button")].find(
    (button) => button.textContent === "Copy Markdown",
  );
  assert.ok(copy, "the copy button renders");
  await act(async () => {
    copy.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  assert.deepEqual(fetched, [MARKDOWN_URL]);
  assert.equal(copied.length, 1);
  assert.equal(await copied[0]?.items["text/plain"], "# Users");
});

test("the Open dropdown links the page's markdown twin, and GitHub only when the page has a source link", async (t) => {
  const without = await openDropdown(t, <PageActions markdownUrl={MARKDOWN_URL} />);
  assert.equal(without[0]?.getAttribute("href"), new URL(MARKDOWN_URL, PAGE_URL).href);
  assert.ok(!without.some((item) => item.getAttribute("href")?.startsWith("https://github.com/")));
  await cleanup();
  const withLink = await openDropdown(
    t,
    <PageActions markdownUrl={MARKDOWN_URL} githubUrl={GITHUB_URL} />,
  );
  assert.equal(withLink.at(-1)?.getAttribute("href"), GITHUB_URL);
});

test("viewOptions: false keeps Copy Markdown and drops the Open dropdown", () => {
  const root = renderRow({ markdownUrl: MARKDOWN_URL, options: { viewOptions: false } });
  // Air-gapped installs keep the copy button; "Open in <assistant>" links to
  // the public internet are useless there.
  assert.deepEqual(buttonLabels(root), ["Copy Markdown"]);
  assert.equal(root.querySelector("[aria-haspopup]"), null);
});

const editLink = (root: ParentNode) =>
  [...root.querySelectorAll("a")].find((link) => link.textContent?.startsWith("Edit this page"));

test("the edit link follows the dropdown when the page has a source link", () => {
  const root = renderRow({ markdownUrl: MARKDOWN_URL, githubUrl: GITHUB_URL });
  const edit = editLink(root);
  assert.equal(edit?.getAttribute("href"), GITHUB_URL);
  const trigger = root.querySelector("[aria-haspopup]");
  assert.ok(trigger && edit, "the dropdown trigger and the edit link both render");
  assert.ok(trigger.compareDocumentPosition(edit) & Node.DOCUMENT_POSITION_FOLLOWING);
});

test("the edit link is left out without a source link or with editLink: false", () => {
  assert.equal(editLink(renderRow({ markdownUrl: MARKDOWN_URL })), undefined);
  const off = renderRow({
    markdownUrl: MARKDOWN_URL,
    githubUrl: GITHUB_URL,
    options: { viewOptions: false, editLink: false },
  });
  assert.equal(editLink(off), undefined);
});

test("pageActions: false renders no row at all", () => {
  const root = renderRow({ markdownUrl: MARKDOWN_URL, options: false });
  assert.equal(root.childNodes.length, 0);
});

test("the rendered row carries both buttons and no inline script or style", () => {
  const root = renderRow({ markdownUrl: MARKDOWN_URL });
  assert.equal(root.querySelectorAll("button").length, 2);
  assert.equal(root.querySelector("script"), null);
  assert.equal(root.querySelector("[style]"), null);
});

test("the server render emits no assistant link, so nothing depends on an origin", () => {
  // The URLs come from `window.location` in an effect; a server render has no
  // location and must not guess one.
  const root = renderRow({ markdownUrl: MARKDOWN_URL });
  assert.equal(root.querySelector("a"), null);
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

const mounted: (() => Promise<void>)[] = [];

async function cleanup() {
  for (const unmount of mounted.splice(0).reverse()) await unmount();
}

async function mount(t: TestContext, node: ReactNode): Promise<HTMLElement> {
  // The jsdom origin is coder.com; this puts the "reader" on a real docs page
  // under the base path, which is what the prompts have to name.
  window.history.replaceState(null, "", PAGE_PATH);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  t.after(cleanup);
  await act(async () => root.render(withFramework(node)));
  return container;
}

async function openDropdown(
  t: TestContext,
  node: ReactNode = <ViewOptions markdownUrl={MARKDOWN_URL} githubUrl={GITHUB_URL} />,
): Promise<HTMLAnchorElement[]> {
  const container = await mount(t, node);
  const trigger = container.querySelector("button[aria-haspopup]");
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
