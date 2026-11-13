import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { SearchItemType } from "fumadocs-ui/components/dialog/search";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { stubHockeyStack } from "../test/hockeystack.js";
import { FORBIDDEN_ELEMENTS, highlightedIndexTexts } from "../test/search-xss.js";
import { SEARCH_GOAL_DELAY_MS } from "./search-analytics.js";
import { ComboboxSearchDialog } from "./search-dialog.js";

const ITEMS: SearchItemType[] = [
  { id: "a", type: "page", content: "Workspace proxies", url: "/admin/workspace-proxies" },
  { id: "b", type: "heading", content: "Deploy a proxy", url: "/admin/workspace-proxies#deploy" },
  {
    id: "c",
    type: "text",
    content: "Proxies relay traffic",
    url: "/admin/workspace-proxies#relay",
  },
];

type DialogProps = Partial<Parameters<typeof ComboboxSearchDialog>[0]>;

async function mount(t: TestContext, items: SearchItemType[] | null, props: DialogProps = {}) {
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
          <ComboboxSearchDialog
            open
            onOpenChange={() => {}}
            search="proxy"
            onSearchChange={() => {}}
            items={items}
            {...props}
            {...next}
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
  const regions = document.querySelectorAll(
    '[role="dialog"] output, [role="dialog"] [role="status"]',
  );
  assert.equal(regions.length, 1, "expected exactly one status region inside the dialog");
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
  assert.equal(listbox?.getAttribute("aria-label"), "Search results");
  const options = [...(listbox?.querySelectorAll('[role="option"]') ?? [])];
  assert.equal(options.length, ITEMS.length);
  for (const option of options) {
    assert.ok(option.id, "every option needs an id for aria-activedescendant");
    assert.equal(option.getAttribute("tabindex"), "-1");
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
  const items: SearchItemType[] = highlightedIndexTexts("workspace").map((content, i) => ({
    id: String(i),
    type: "text",
    content,
    url: `/guide#hit-${i}`,
  }));
  await mount(t, items, { search: "workspace" });
  const dialog = document.querySelector('[role="dialog"]');
  assert.equal(dialog?.querySelector(FORBIDDEN_ELEMENTS), null);
  assert.equal(
    document.head.querySelector("meta[http-equiv]"),
    null,
    "no meta was hoisted into <head>",
  );
  assert.equal(dialog?.querySelectorAll("span.text-fd-primary").length, items.length);
});

test("a benign hit still highlights the matched word", async (t) => {
  const [highlighted = ""] = highlightedIndexTexts("workspace");
  await mount(t, [{ id: "a", type: "text", content: highlighted, url: "/guide" }]);
  const mark = document.querySelector('[role="option"] span.text-fd-primary');
  assert.equal(mark?.textContent, "workspace");
});

test("a search sends one HockeyStack goal with the trimmed term once typing settles", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, ITEMS, { search: "p" });
  await render({ search: "pro" });
  await render({ search: " proxy " });
  assert.deepEqual(goals, []);
  await wait(SEARCH_GOAL_DELAY_MS + 100);
  assert.deepEqual(goals, [["Docs Search", { search_term: "proxy" }]]);
  await render({ search: "proxy", items: [] });
  await wait(SEARCH_GOAL_DELAY_MS + 100);
  assert.equal(goals.length, 1, "a re-render with the same term sends nothing");
});

test("selecting a result sends the goal at once and not again when the delay ends", async (t) => {
  const goals = stubHockeyStack(t);
  await mount(t, ITEMS, { search: "proxy" });
  await press("Enter");
  assert.deepEqual(goals, [["Docs Search", { search_term: "proxy" }]]);
  await wait(SEARCH_GOAL_DELAY_MS + 100);
  assert.equal(goals.length, 1);
});

test("an empty or whitespace-only search sends no goal", async (t) => {
  const goals = stubHockeyStack(t);
  const { render } = await mount(t, null, { search: "" });
  await render({ search: "   " });
  await wait(SEARCH_GOAL_DELAY_MS + 100);
  assert.deepEqual(goals, []);
});

test("a search before HockeyStack has loaded does not throw", async (t) => {
  await mount(t, ITEMS, { search: "proxy" });
  await press("Enter");
  await wait(SEARCH_GOAL_DELAY_MS + 100);
});
