import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type {
  SearchResult,
  SearchResultItem,
  SearchResultRecord,
} from "fumadocs-core/search/client";
import { loader } from "fumadocs-core/source";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { stubHockeyStack } from "../test/hockeystack.js";
import { FORBIDDEN_ELEMENTS, corpusIndexTexts } from "../test/search-xss.js";
import { SearchDialog } from "fumadocs-ui/components/dialog/search";
import DocsSearchDialog, { SearchDialogView } from "./search-dialog.js";
import { SEARCH_GOAL_DELAY_MS } from "./search-analytics.js";
import { createDocsSearchRoute } from "./search.js";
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
  dataQuery?: string;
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
            data={toData(
              "items" in next ? next.items : items,
              next.dataQuery ?? next.search ?? props.dataQuery ?? props.search,
            )}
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

for (const [pathname, expected] of [
  ["/code-server/FAQ", ["Install code-server"]],
  ["/admin/security", ["Install Coder"]],
] as const) {
  test(`the search dialog on ${pathname} finds only that product's pages`, async (t) => {
    const page = (path: string, title: string) => ({
      type: "page" as const,
      path,
      data: {
        title,
        body: () => createElement("p"),
        toc: [],
        structuredData: { headings: [], contents: [] },
      },
    });
    const source = loader({
      baseUrl: "/",
      source: {
        files: [
          page("install.md", "Install Coder"),
          page("code-server/install.md", "Install code-server"),
        ],
      },
    });
    const from = `/scoped${pathname}/api/search`;
    const index = await (await createDocsSearchRoute(source as never).GET()).text();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(index)) as typeof fetch;
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    t.after(async () => {
      globalThis.fetch = realFetch;
      await act(async () => root.unmount());
      container.remove();
    });
    await act(async () => {
      root.render(
        <FrameworkProvider
          usePathname={() => pathname}
          useRouter={() => ({ push() {}, replace() {}, refresh() {}, prefetch() {} }) as never}
          useParams={() => ({})}
        >
          <DocsSearchDialog api={from} delayMs={0} open onOpenChange={() => {}} />
        </FrameworkProvider>,
      );
    });
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    assert.ok(input, "expected the search input to render");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
        input,
        "install",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const names = () =>
      [...document.querySelectorAll('[role="dialog"] [role="option"]')].map(
        (option) => option.querySelector("p")?.textContent ?? "",
      );
    for (let i = 0; i < 40 && names().length === 0; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    }
    assert.deepEqual(names(), expected);
  });
}

const settle = () => wait(SEARCH_GOAL_DELAY_MS + 100);
const GOAL = ["Docs Search", { search_term: "proxy" }];

test("Docs Search goal: a term with results is sent once, trimmed, after typing settles", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, ITEMS, { search: "p" });
  await render({ search: "pro" });
  await render({ search: " proxy " });
  assert.deepEqual(goals, []);
  await settle();
  assert.deepEqual(goals, [GOAL]);
  await render({ search: "proxy" });
  await settle();
  assert.equal(goals.length, 1, "a re-render with the same term sends nothing");
});

test("Docs Search goal: selecting a result sends the goal at once and not again when the delay ends", async (t) => {
  const goals = stubHockeyStack(t);
  await mount(t, ITEMS, { search: "proxy" });
  await press("Enter");
  assert.deepEqual(goals, [GOAL]);
  await settle();
  assert.equal(goals.length, 1);
});

test("Docs Search goal: a search with no results sends nothing", async (t) => {
  const goals = stubHockeyStack(t);
  await mount(t, [], { search: "proxy" });
  await settle();
  assert.deepEqual(goals, []);
});

test("Docs Search goal: results for an earlier term do not send the current one", async (t) => {
  const goals = stubHockeyStack(t);
  await mount(t, ITEMS, { search: "proxy", dataQuery: "pro" });
  await press("Enter");
  await settle();
  assert.deepEqual(goals, []);
});

test("Docs Search goal: an empty or whitespace-only search sends nothing", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, null, { search: "" });
  await render({ search: "   " });
  await settle();
  assert.deepEqual(goals, []);
});

for (const [name, term] of [
  ["a token-shaped term", "coder_session_AbCdEf0123456789xyz"],
  ["an email address", "who is jo@example.com"],
  ["a term over 100 characters", "a b ".repeat(26)],
] as const) {
  test(`Docs Search goal: ${name} sends nothing, even with results`, async (t) => {
    const goals = stubHockeyStack(t);
    await mount(t, ITEMS, { search: term });
    await press("Enter");
    await settle();
    assert.deepEqual(goals, []);
  });
}

test("Docs Search goal: a 100-character term is sent whole", async (t) => {
  const goals = stubHockeyStack(t);
  const term = `${"ab ".repeat(33)}a`;
  await mount(t, ITEMS, { search: term });
  await settle();
  assert.deepEqual(goals, [["Docs Search", { search_term: term }]]);
});

test("Docs Search goal: a term that grows into a token shape stops being sent", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, ITEMS, { search: "abcdefghij" });
  await settle();
  await render({ search: "abcdefghijklmnopqrstuvwxyz" });
  await settle();
  assert.deepEqual(goals, [["Docs Search", { search_term: "abcdefghij" }]]);
});

test("Docs Search goal: a search dismissed before the delay ends is not sent", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, ITEMS, { search: "proxy" });
  await render({ open: false });
  await settle();
  assert.deepEqual(goals, []);
});

test("Docs Search goal: a dialog reopened with the same term sends it again", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, ITEMS, { search: "proxy" });
  await settle();
  await render({ open: false });
  await render({ open: true });
  await settle();
  assert.deepEqual(goals, [GOAL, GOAL]);
});

for (const consent of ["DENY", "NOT_CHOSEN", "absent", "throws"] as const) {
  test(`Docs Search goal: analytics consent ${consent} sends nothing`, async (t) => {
    const goals = stubHockeyStack(t, consent);
    await mount(t, ITEMS, { search: "proxy" });
    await press("Enter");
    await settle();
    assert.deepEqual(goals, []);
  });
}

function uncaughtErrors(t: TestContext) {
  const messages: string[] = [];
  const listener = (event: ErrorEvent) => {
    event.preventDefault();
    messages.push(event.message);
  };
  window.addEventListener("error", listener);
  t.after(() => window.removeEventListener("error", listener));
  return messages;
}

test("Docs Search goal: a goal that is not a function neither throws nor sends", async (t) => {
  stubHockeyStack(t);
  window.HockeyStack = { goal: "not a function" };
  const errors = uncaughtErrors(t);
  await mount(t, ITEMS, { search: "proxy" });
  await press("Enter");
  await settle();
  assert.deepEqual(errors, []);
});

test("Docs Search goal: a goal that throws is contained", async (t) => {
  stubHockeyStack(t);
  let calls = 0;
  window.HockeyStack = {
    goal: () => {
      calls += 1;
      throw new Error("tag changed");
    },
  };
  const errors = uncaughtErrors(t);
  await mount(t, ITEMS, { search: "proxy" });
  await press("Enter");
  await settle();
  assert.equal(calls, 1);
  assert.deepEqual(errors, []);
});

test("Docs Search goal: a search before HockeyStack has loaded does not throw", async (t) => {
  stubHockeyStack(t);
  delete window.HockeyStack;
  await mount(t, ITEMS, { search: "proxy" });
  await press("Enter");
  await settle();
});
