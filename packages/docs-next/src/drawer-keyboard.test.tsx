import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { DrawerKeyboard } from "./drawer-keyboard.js";

function Harness({ initialOpen }: { initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <>
      <header id="nd-subnav">
        <button
          type="button"
          id="header-toggle"
          aria-controls="nd-sidebar-mobile"
          onClick={() => setOpen((v) => !v)}
        >
          Toggle
        </button>
      </header>
      {open ? (
        <aside id="nd-sidebar-mobile" data-state="open">
          <a href="/a" id="drawer-link">
            A
          </a>
          <button
            type="button"
            id="drawer-toggle"
            aria-controls="nd-sidebar-mobile"
            onClick={() => setOpen((v) => !v)}
          >
            Close
          </button>
        </aside>
      ) : null}
      <DrawerKeyboard open={open} setOpen={setOpen} />
    </>
  );
}

async function mount(t: TestContext, initialOpen = true) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<Harness initialOpen={initialOpen} />));
}

async function pressEscape(target: Element) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
}

const drawer = () => document.getElementById("nd-sidebar-mobile");
const byId = (id: string) => document.getElementById(id) as HTMLElement;

test("Escape closes the open drawer and focuses the header toggle", async (t) => {
  await mount(t);
  byId("drawer-link").focus();
  await pressEscape(document.activeElement as Element);
  assert.equal(drawer(), null);
  assert.equal(document.activeElement, byId("header-toggle"));
});

test("Escape with focus on the header toggle closes the drawer and keeps focus there", async (t) => {
  await mount(t);
  byId("header-toggle").focus();
  await pressEscape(byId("header-toggle"));
  assert.equal(drawer(), null);
  assert.equal(document.activeElement, byId("header-toggle"));
});

test("Escape does nothing when the drawer is closed", async (t) => {
  await mount(t, false);
  const other = document.createElement("input");
  document.body.append(other);
  t.after(() => other.remove());
  other.focus();
  await pressEscape(other);
  assert.equal(document.activeElement, other);
});

test("Escape inside another open overlay is left to that overlay", async (t) => {
  await mount(t);
  const popover = document.createElement("div");
  popover.setAttribute("role", "dialog");
  popover.setAttribute("data-state", "open");
  document.body.append(popover);
  t.after(() => popover.remove());
  await pressEscape(popover);
  assert.ok(drawer(), "the drawer should stay open");
});

test("an Escape another handler already consumed is ignored", async (t) => {
  await mount(t);
  await act(async () => {
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    event.preventDefault();
    byId("drawer-link").dispatchEvent(event);
  });
  assert.ok(drawer(), "the drawer should stay open");
});

test("closing with the toggle inside the drawer moves focus to the header toggle", async (t) => {
  await mount(t);
  byId("drawer-toggle").focus();
  await act(async () => byId("drawer-toggle").click());
  assert.equal(drawer(), null);
  assert.equal(document.activeElement, byId("header-toggle"));
});

test("Escape in the drawer marks the event handled so other document-level Escape listeners skip it", async (t) => {
  await mount(t);
  const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  await act(async () => {
    byId("drawer-link").dispatchEvent(event);
  });
  assert.equal(drawer(), null);
  assert.equal(
    event.defaultPrevented,
    true,
    "another document-level Escape listener (for example #139's BetaBanner) must see defaultPrevented",
  );
});
