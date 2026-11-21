import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type {
  SearchResult,
  SearchResultItem,
  SearchResultRecord,
} from "fumadocs-core/search/client";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FORBIDDEN_ELEMENTS, corpusIndexTexts } from "../test/search-xss.js";
import { SearchDialog } from "fumadocs-ui/components/dialog/search";
import { SearchDialogView } from "./search-dialog.js";
import { SearchResultItem as DocsSearchResultItem } from "./search-markdown.js";

const EMPTY_HAST: SearchResultRecord["hastContent"] = { type: "root", children: [] };

function record(
  id: string,
  type: SearchResultRecord["type"],
  content: string,
  url: string,
): SearchResultRecord {
  return { id, type, content, url, hastContent: EMPTY_HAST };
}

const ITEMS = [
  record("a", "page", "Workspace proxies", "/admin/workspace-proxies"),
  record("b", "heading", "Deploy a proxy", "/admin/workspace-proxies#deploy"),
  record("c", "text", "Proxies relay traffic", "/admin/workspace-proxies#relay"),
];

type DialogProps = Partial<Omit<Parameters<typeof SearchDialogView>[0], "data">> & {
  items?: SearchResultItem[] | null;
};

function toData(items: DialogProps["items"], query = "proxy"): SearchResult | undefined {
  return items ? { query, items } : undefined;
}

async function mount(t: TestContext, items: DialogProps["items"], props: DialogProps = {}) {
  const pushed: string[] = [];
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const render = async (next: DialogProps = {}) => {
    await act(async () => {
      root.render(
        <FrameworkProvider
          usePathname={() => "/"}
          useRouter={() =>
            ({
              push: (url: string) => pushed.push(url),
              replace() {},
              refresh() {},
              prefetch() {},
            }) as never
          }
          useParams={() => ({})}
        >
          <SearchDialogView
            open
            onOpenChange={() => {}}
            search="proxy"
            onSearchChange={() => {}}
            {...props}
            {...next}
            data={toData("items" in next ? next.items : items, next.search ?? props.search)}
          />
        </FrameworkProvider>,
      );
    });
  };
  await render();
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  if (props.open !== false) assert.ok(input, "expected the search input to render");
  return { input: input as HTMLInputElement, pushed, render };
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function status() {
  const regions = document.querySelectorAll('[role="dialog"] output');
  assert.equal(
    regions.length,
    1,
    "expected exactly one result-count live region inside the dialog",
  );
  const region = regions[0] as HTMLElement;
  assert.equal(region.getAttribute("aria-live"), "polite");
  return region.textContent;
}

async function press(key: string) {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  });
}

test("the input is a combobox that controls a named listbox of options", async (t) => {
  const { input } = await mount(t, ITEMS);
  assert.equal(input.getAttribute("role"), "combobox");
  assert.equal(input.getAttribute("aria-label"), "Search the docs");
  assert.equal(input.getAttribute("aria-expanded"), "true");
  const listbox = document.getElementById(input.getAttribute("aria-controls") ?? "");
  assert.equal(listbox?.getAttribute("role"), "listbox");
  assert.ok(listbox?.getAttribute("aria-label"), "the listbox is named");
  assert.equal(document.querySelectorAll('[role="listbox"]').length, 1, "no listbox wraps another");
  const options = [...(listbox?.querySelectorAll('[role="option"]') ?? [])];
  assert.equal(options.length, ITEMS.length);
  for (const option of options) {
    assert.ok(option.id, "every option needs an id for aria-activedescendant");
  }
  assert.deepEqual(
    options.map((option) => option.getAttribute("aria-selected")),
    ["true", "false", "false"],
  );
  assert.equal(input.getAttribute("aria-activedescendant"), options[0]?.id);
});

test("arrow keys move aria-activedescendant and Enter opens the highlighted result", async (t) => {
  const { input, pushed } = await mount(t, ITEMS);
  const options = [...document.querySelectorAll('[role="option"]')];
  await press("ArrowDown");
  assert.equal(input.getAttribute("aria-activedescendant"), options[1]?.id);
  assert.equal(options[1]?.getAttribute("aria-selected"), "true");
  assert.equal(options[0]?.getAttribute("aria-selected"), "false");
  await press("ArrowDown");
  assert.equal(input.getAttribute("aria-activedescendant"), options[2]?.id);
  await press("ArrowUp");
  assert.equal(input.getAttribute("aria-activedescendant"), options[1]?.id);
  await press("Enter");
  assert.deepEqual(pushed, ["/admin/workspace-proxies#deploy"]);
});

test("with no results the combobox is collapsed and the message is not an empty listbox", async (t) => {
  const { input } = await mount(t, []);
  assert.equal(input.getAttribute("aria-expanded"), "false");
  assert.equal(input.hasAttribute("aria-activedescendant"), false);
  const list = document.getElementById(input.getAttribute("aria-controls") ?? "");
  assert.equal(list?.hasAttribute("role"), false);
  assert.match(list?.textContent ?? "", /No results found/);
});

test("announces the result count once the results settle", async (t) => {
  await mount(t, ITEMS, { announceDelayMs: 200 });
  assert.equal(status(), "");
  await wait(250);
  assert.equal(status(), "3 results");
});

test("announces a single result in the singular", async (t) => {
  await mount(t, ITEMS.slice(0, 1), { announceDelayMs: 0 });
  await wait(10);
  assert.equal(status(), "1 result");
});

test("announces No results found for an empty result set", async (t) => {
  await mount(t, [], { announceDelayMs: 0 });
  await wait(10);
  assert.equal(status(), "No results found");
});

test("announces Searching while the index is loading", async (t) => {
  await mount(t, null, { isLoading: true, announceDelayMs: 0 });
  await wait(10);
  assert.equal(status(), "Searching");
});

test("a failed search shows Fumadocs' Search failed status, announced once", async (t) => {
  await mount(t, null, { error: new Error("index fetch failed"), announceDelayMs: 0 });
  await wait(10);
  const failed = document.querySelector('[role="dialog"] p[role="status"]');
  assert.equal(failed?.textContent, "Search failed");
  assert.equal(status(), "");
});

test("announces nothing before a query is typed, even with suggested links", async (t) => {
  await mount(t, ITEMS, { search: "", announceDelayMs: 0 });
  await wait(10);
  assert.equal(status(), "");
});

test("typing quickly announces only the settled result", async (t) => {
  const { render } = await mount(t, null, { isLoading: true, announceDelayMs: 200 });
  await wait(50);
  await render({ items: [], isLoading: false, search: "pr" });
  await wait(50);
  await render({ items: ITEMS, isLoading: false, search: "proxy" });
  await wait(50);
  assert.equal(status(), "");
  await wait(250);
  assert.equal(status(), "3 results");
});

test("closing returns focus to the element that had it when the dialog opened", async (t) => {
  const trigger = document.createElement("button");
  trigger.textContent = "Search";
  document.body.append(trigger);
  t.after(() => trigger.remove());
  trigger.focus();
  const { render } = await mount(t, ITEMS, { open: false });
  await render({ open: true });
  assert.notEqual(document.activeElement, trigger, "focus should move into the dialog");
  await render({ open: false });
  await wait(10);
  assert.equal(document.activeElement, trigger);
});

test("closing returns focus to a clicked trigger that did not take focus", async (t) => {
  const trigger = document.createElement("button");
  trigger.textContent = "Search";
  document.body.append(trigger);
  t.after(() => trigger.remove());
  (document.activeElement as HTMLElement | null)?.blur();
  const { render } = await mount(t, ITEMS, { open: false });
  trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  await render({ open: true });
  await render({ open: false });
  await wait(10);
  assert.equal(document.activeElement, trigger);
});

test("selecting a heading result focuses the destination heading, not the opener", async (t) => {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  t.after(() => trigger.remove());
  trigger.focus();
  const heading = document.createElement("h2");
  heading.id = "deploy";
  document.body.append(heading);
  t.after(() => heading.remove());
  const { render } = await mount(t, ITEMS, { open: false });
  await render({ open: true });
  await press("ArrowDown");
  await press("Enter");
  await render({ open: false });
  await wait(10);
  assert.notEqual(document.activeElement, trigger, "focus should not return to the opener");
  assert.equal(document.activeElement, heading);
  assert.equal(heading.getAttribute("tabindex"), "-1");
});

test("selecting a non-heading result focuses the page's h1, not the opener", async (t) => {
  const trigger = document.createElement("button");
  document.body.append(trigger);
  t.after(() => trigger.remove());
  trigger.focus();
  const ndPage = document.createElement("div");
  ndPage.id = "nd-page";
  const h1 = document.createElement("h1");
  h1.textContent = "Workspace proxies";
  ndPage.append(h1);
  document.body.append(ndPage);
  t.after(() => ndPage.remove());
  const { render } = await mount(t, ITEMS, { open: false });
  await render({ open: true });
  await press("Enter");
  await render({ open: false });
  await wait(10);
  assert.notEqual(document.activeElement, trigger, "focus should not return to the opener");
  assert.equal(document.activeElement, h1);
});

test("an unchanged result count is announced again", async (t) => {
  const { render } = await mount(t, ITEMS, { announceDelayMs: 200 });
  await wait(250);
  assert.equal(status(), "3 results");
  const region = document.querySelector('[role="dialog"] output') as HTMLElement;
  const changes: string[] = [];
  const observer = new MutationObserver(() => changes.push(region.textContent ?? ""));
  observer.observe(region, { childList: true, characterData: true, subtree: true });
  // A different query that resolves to the same count: a real reader typing
  // on would settle at the same message twice in a row.
  await render({ items: ITEMS, search: "proxies" });
  await wait(250);
  observer.disconnect();
  assert.ok(changes.includes(""), "the region is cleared before the repeated message is written");
  assert.equal(status(), "3 results");
});

test("corpus-shaped hits render as text, never as live elements", async (t) => {
  const items = corpusIndexTexts().map((content, i) =>
    record(String(i), "text", content, `/guide#hit-${i}`),
  );
  await mount(t, items, { search: "workspace" });
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog?.querySelector(FORBIDDEN_ELEMENTS), null);
  assert.equal(
    document.head.querySelector("meta[http-equiv]"),
    null,
    "no meta was hoisted into <head>",
  );
  assert.equal(dialog?.querySelectorAll('[role="option"]').length, items.length);
});

test("table rows render as cells under their table's header, as options of the one listbox", async (t) => {
  const row = (id: string, content: string): SearchResultRecord => ({
    id,
    type: "text",
    url: `/reference#${id}`,
    content,
    table: "table-0",
    hastContent: EMPTY_HAST,
  });
  const rows = [
    row("r1", "| Flag | Description |\n| ---- | ----------- |\n| `--url` | The **server** URL. |"),
    row(
      "r2",
      "| Flag | Description |\n| ---- | ----------- |\n| `--token` | A token with a \\| pipe. |",
    ),
  ];
  await mount(t, [{ type: "table", id: "r1", columns: 2, header: EMPTY_HAST, rows }]);
  const dialog = document.querySelector('[role="dialog"]');
  const options = [...(dialog?.querySelectorAll('[role="option"]') ?? [])];
  assert.equal(options.length, 2);
  assert.equal(options[0]?.querySelector("code")?.textContent, "--url");
  assert.equal(options[0]?.querySelector("strong")?.textContent, "server");
  assert.equal(options[1]?.textContent, "--tokenA token with a | pipe.");
  const group = dialog?.querySelector('[role="group"]');
  assert.equal(group?.querySelector('[aria-hidden="true"]')?.textContent, "FlagDescription");
  assert.equal(dialog?.querySelectorAll('[role="listbox"]').length, 1);
  assert.equal(dialog?.querySelectorAll("table").length, 0);
});

test("raw HTML in a table row's cells and header renders as text, never as live elements", async (t) => {
  const payloads = [
    '<img src="x" onerror="alert(1)">',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  ];
  const rows = payloads.map((payload, i) => ({
    id: `x${i}`,
    type: "text" as const,
    url: `/reference#x${i}`,
    content: `| ${payload} | Description |\n| --- | --- |\n| ${payload} | cell |`,
    table: "table-x",
    hastContent: EMPTY_HAST,
  }));
  await mount(t, [{ type: "table", id: "x0", columns: 2, header: EMPTY_HAST, rows }]);
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog?.querySelector(`${FORBIDDEN_ELEMENTS}, img`), null);
  const options = [...(dialog?.querySelectorAll('[role="option"]') ?? [])];
  assert.equal(options.length, 2);
  assert.ok(options[0]?.textContent?.includes("onerror"), "the payload shows as text");
  const header = dialog?.querySelector('[role="group"] [aria-hidden="true"]');
  assert.ok(header?.textContent?.includes("onerror"), "the header payload shows as text");
});

test("results can change from plain items to a table without breaking the list", async (t) => {
  const row = record(
    "r1",
    "text",
    "| Flag | Description |\n| ---- | ----------- |\n| `--url` | The URL. |",
    "/reference#r1",
  );
  const { render } = await mount(t, ITEMS);
  await render({
    items: [{ type: "table", id: "r1", columns: 2, header: EMPTY_HAST, rows: [row] }, ...ITEMS],
  });
  assert.equal(document.querySelectorAll('[role="option"]').length, 4);
  await render({ items: ITEMS });
  assert.equal(document.querySelectorAll('[role="option"]').length, 3);
});

test("a caller cannot replace the safe renderer of a result item", async (t) => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(
      <FrameworkProvider
        usePathname={() => "/"}
        useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
        useParams={() => ({})}
      >
        <SearchDialog open onOpenChange={() => {}} search="" onSearchChange={() => {}}>
          <DocsSearchResultItem
            item={record("a", "text", 'Safe <iframe src="https://example.invalid/">', "/a")}
            renderMarkdown={() => <iframe title="unsafe" />}
            onClick={() => {}}
          />
        </SearchDialog>
      </FrameworkProvider>,
    );
  });
  assert.equal(container.querySelector("iframe"), null);
  assert.match(container.textContent ?? "", /Safe/);
});

function productLabel(option: Element | undefined): HTMLElement | null {
  return option?.querySelector<HTMLElement>("[data-search-product]") ?? null;
}

// The options have no aria-label, so their accessible name is their text, screen-reader text included.
function accessibleNames(): string[] {
  return [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? "");
}

const LABELLED = { productLabels: true };

const MIXED_HITS = [
  record("cs", "page", "Install", "/code-server/install"),
  record("cs-h", "heading", "Debian, Ubuntu", "/code-server/install#debian"),
  record("coder", "page", "Install Coder", "/install"),
  record("coder-t", "text", "Run the installer", "/install#script"),
];

test("results carry no product label unless the dialog asks for them", async (t) => {
  await mount(t, MIXED_HITS);
  // Strings, not elements: a failing assert would inspect a jsdom node and its React fiber, which exhausts the heap.
  assert.equal(document.querySelector("[data-search-product]")?.outerHTML, undefined);
  assert.deepEqual(accessibleNames(), [
    "Install",
    "Debian, Ubuntu",
    "Install Coder",
    "Run the installer",
  ]);
  const paragraph = document.querySelector('[role="option"] p');
  assert.ok(paragraph?.parentElement?.classList.contains("prose"), "fumadocs' own structure");
});

test("with product labels on, every hit names its product, Coder's included", async (t) => {
  await mount(t, MIXED_HITS, LABELLED);
  assert.deepEqual(accessibleNames(), [
    "Install, code-server",
    "Debian, Ubuntu, code-server",
    "Install Coder, Coder",
    "Run the installer, Coder",
  ]);
  const [csPage, csHeading] = [...document.querySelectorAll('[role="option"]')];
  assert.equal(productLabel(csPage)?.dataset.searchProduct, "code-server");
  assert.equal(productLabel(csHeading)?.dataset.searchProduct, "code-server");
});

test("a labelled row's paragraph keeps the margin reset it had as the prose's only child", async (t) => {
  await mount(t, MIXED_HITS, LABELLED);
  for (const option of document.querySelectorAll('[role="option"]')) {
    const wrapper = option.querySelector("p")?.parentElement;
    assert.ok(wrapper?.parentElement?.classList.contains("prose"), option.textContent ?? "");
    assert.ok(wrapper?.classList.contains("[&>p]:my-0"), wrapper?.className);
  }
});

// jsdom has no CSS Custom Highlight API, which fumadocs' highlighter skips without.
function stubHighlights(t: TestContext): Map<string, Set<StaticRange>> {
  const highlights = new Map<string, Set<StaticRange>>();
  class FakeHighlight extends Set<StaticRange> {}
  for (const [key, value] of [
    ["Highlight", FakeHighlight],
    ["CSS", { highlights }],
  ] as const) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  return highlights;
}

for (const query of ["code", "server"]) {
  test(`a search for "${query}" highlights the hits, never their product labels`, async (t) => {
    const highlights = stubHighlights(t);
    const hits = [
      record("cs", "page", "Install code-server", "/code-server/install"),
      record("coder", "page", "Install Coder", "/install"),
    ];
    await mount(t, hits, { ...LABELLED, search: query });
    const ranges = [...(highlights.get("fd-search") ?? [])];
    assert.ok(ranges.length > 0, "the hits are highlighted");
    for (const range of ranges) {
      const label = range.startContainer.parentElement?.closest("[data-search-product]");
      assert.equal(label?.textContent, undefined, "highlighted inside a product label");
    }
  });
}

test("the product label comes from the result's route, never its content", async (t) => {
  await mount(
    t,
    [
      record("a", "page", "code-server", "/user-guides/workspace-access/code-server"),
      record("b", "page", "Coder", "/code-server/coder"),
    ],
    LABELLED,
  );
  const [coder, codeServer] = [...document.querySelectorAll('[role="option"]')].map(productLabel);
  assert.equal(coder?.dataset.searchProduct, "coder");
  assert.equal(codeServer?.dataset.searchProduct, "code-server");
});

test("a code-server table row is labelled for screen readers", async (t) => {
  const row: SearchResultRecord = {
    ...record(
      "r1",
      "text",
      "| Flag | Description |\n| --- | --- |\n| `--auth` | The auth type. |",
      "/code-server/FAQ#r1",
    ),
    table: "table-0",
  };
  await mount(
    t,
    [{ type: "table", id: "r1", columns: 2, header: EMPTY_HAST, rows: [row] }],
    LABELLED,
  );
  const label = productLabel(document.querySelector('[role="option"]') ?? undefined);
  assert.equal(label?.dataset.searchProduct, "code-server");
  assert.deepEqual(accessibleNames(), ["--authThe auth type., code-server"]);
});

test("corpus-shaped code-server hits render as text and keep their label", async (t) => {
  const items = corpusIndexTexts().flatMap((content, i) => [
    record(`p${i}`, "page", content, `/code-server/hit-${i}`),
    record(`t${i}`, "text", content, `/code-server/hit-${i}#x`),
  ]);
  await mount(t, items, { ...LABELLED, search: "workspace" });
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog?.querySelector(FORBIDDEN_ELEMENTS), null);
  assert.equal(document.head.querySelector("meta[http-equiv]"), null, "nothing hoisted");
  const options = [...(dialog?.querySelectorAll('[role="option"]') ?? [])];
  assert.equal(options.length, items.length);
  for (const option of options) {
    const label = productLabel(option);
    assert.equal(label?.dataset.searchProduct, "code-server");
    assert.equal(label?.children.length, 1, "the label holds only its own separator");
  }
});
