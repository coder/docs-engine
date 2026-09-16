import assert from "node:assert/strict";
import test from "node:test";
import { DropdownCaret, ExternalLinkMark } from "@coder/docs-ui";
import { FrameworkProvider } from "fumadocs-core/framework";
import { MarkdownCopyButton } from "fumadocs-ui/layouts/docs/page";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PageActions } from "./page-actions.js";
import { ViewOptionItem, ViewOptions } from "./view-options.js";

type ActionProps = { markdownUrl?: string; githubUrl?: string };
type Row = ReactElement<{ className?: string; children: ReactElement<ActionProps>[] }>;

const MARKDOWN_URL = "/beta-docs/@2.36/llms.mdx/admin/users.md";

// fumadocs' copy button reads the current pathname through `fumadocs-core`'s
// framework context, which a real page gets from the Next `RootProvider` in
// `DocsProvider`. This test renders the row on its own, so it supplies the
// context itself rather than standing up the whole shell.
const withFramework = (children: ReactElement) =>
  renderToStaticMarkup(
    <FrameworkProvider
      usePathname={() => "/@2.36/admin/users"}
      useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
      useParams={() => ({})}
    >
      {children}
    </FrameworkProvider>,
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
  const html = withFramework(PageActions({ markdownUrl: MARKDOWN_URL }) as ReactElement);
  assert.match(html, /Copy Markdown/);
  assert.match(html, /Open/);
  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /style="/);
});

test("the server render emits no assistant link, so nothing depends on an origin", () => {
  // The URLs come from `window.location` in an effect; a server render has no
  // location and must not guess one.
  const html = withFramework(PageActions({ markdownUrl: MARKDOWN_URL }) as ReactElement);
  assert.doesNotMatch(html, /chatgpt\.com|claude\.ai|cursor\.com|scira\.ai/);
});

function pathDataOf(html: string): string[] {
  return [...html.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map((match) => match[1] as string);
}

test("the Open trigger carries the shared dropdown caret, so it reads as a dropdown", () => {
  const html = renderToStaticMarkup(
    <ViewOptions markdownUrl="/beta-docs/llms.mdx/admin/users.md" />,
  );
  const trigger = html.match(/<button[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
  assert.match(trigger, /Open/);
  // Radix supplies the semantics (`aria-haspopup`, `aria-expanded`); the caret
  // is the visual half of the same statement and stays out of the a11y tree.
  assert.match(trigger, /aria-haspopup="dialog"/);
  assert.match(trigger, /aria-expanded="false"/);
  assert.match(trigger, /<svg[^>]*aria-hidden="true"/, "the caret is decorative");
  assert.equal(trigger.match(/<svg/g)?.length, 1, "exactly one glyph on the trigger");
  // The same glyph the version switcher uses, not a second one drawn here.
  assert.deepEqual(pathDataOf(trigger), pathDataOf(renderToStaticMarkup(<DropdownCaret />)));
  assert.doesNotMatch(html, /style=|<script/);
});

// `ViewOptions` cannot show these: the popover's contents live behind a Radix
// portal that renders nothing on the server, so the items are asserted through
// the `ViewOptionItem` seam.
test("an item that leaves the docs carries the shared external mark, right-aligned", () => {
  const html = renderToStaticMarkup(
    <ViewOptionItem
      link={{ title: "Open in ChatGPT", href: "https://chatgpt.com/?prompt=x", external: true }}
    />,
  );
  assert.match(html, /href="https:\/\/chatgpt\.com\/\?prompt=x"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noreferrer noopener"/);
  assert.deepEqual(pathDataOf(html), pathDataOf(renderToStaticMarkup(<ExternalLinkMark />)));
  const mark = html.match(/<svg[^>]*class="([^"]*)"/)?.[1] ?? "";
  // `ms-auto` pushes the mark to the row's trailing edge; `shrink-0` keeps a
  // wrapping label from taking the glyph's width and squashing it.
  assert.ok(mark.split(" ").includes("ms-auto"), mark);
  assert.ok(mark.split(" ").includes("shrink-0"), mark);
  assert.match(html, /<svg[^>]*aria-hidden="true"/);
});

test("the markdown twin stays inside the docs, so its item carries no mark", () => {
  const html = renderToStaticMarkup(
    <ViewOptionItem
      link={{
        title: "View as Markdown",
        href: "https://coder.com/beta-docs/llms.mdx/admin/users.md",
        external: false,
      }}
    />,
  );
  assert.match(html, /View as Markdown/);
  assert.doesNotMatch(html, /<svg/);
});
