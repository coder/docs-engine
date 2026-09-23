import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { SearchItemType } from "fumadocs-ui/components/dialog/search";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ComboboxSearchDialog } from "./search-dialog.js";

const ITEMS: SearchItemType[] = [
  { id: "a", type: "page", content: "Workspace proxies", url: "/admin/workspace-proxies" },
  { id: "b", type: "heading", content: "Deploy a proxy", url: "/admin/workspace-proxies#deploy" },
  { id: "c", type: "text", content: "Proxies relay traffic", url: "/admin/workspace-proxies#relay" },
];

async function mount(t: TestContext, items: SearchItemType[] | null) {
  const pushed: string[] = [];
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
        />
      </FrameworkProvider>,
    );
  });
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  assert.ok(input, "expected the search input to render");
  return { input, pushed };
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
