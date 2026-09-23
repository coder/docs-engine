import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SidebarFocus } from "./sidebar-focus.js";

async function mountChrome() {
  document.body.innerHTML = `
    <aside id="nd-sidebar" data-collapsed="false">
      <a href="/docs">Home</a>
      <button data-collapsed="false" aria-label="Collapse Sidebar">collapse</button>
    </aside>
    <div data-sidebar-panel="">
      <button data-collapsed="false" aria-label="Collapse Sidebar">expand</button>
      <button aria-label="Open Search">search</button>
    </div>
    <main><a href="#x" id="content-link">content</a></main>
    <div id="mount"></div>`;
  const root = createRoot(document.getElementById("mount") as HTMLElement);
  await act(async () => root.render(<SidebarFocus />));
  const sidebar = document.getElementById("nd-sidebar") as HTMLElement;
  const q = (s: string) => document.querySelector(s) as HTMLElement;
  return {
    sidebarToggle: q("#nd-sidebar button"),
    sidebarLink: q("#nd-sidebar a"),
    panelToggle: q("[data-sidebar-panel] button"),
    panelSearch: q("[data-sidebar-panel] button + button"),
    contentLink: q("#content-link"),
    async setCollapsed(collapsed: boolean) {
      await act(async () => {
        for (const el of document.querySelectorAll("[data-collapsed]")) {
          el.setAttribute("data-collapsed", String(collapsed));
        }
        sidebar.setAttribute("data-collapsed", String(collapsed));
        await Promise.resolve();
      });
    },
    unmount: () => act(() => root.unmount()),
  };
}

test("collapsing from the sidebar's own button moves focus to the pill's toggle", async () => {
  const c = await mountChrome();
  c.sidebarToggle.focus();
  await c.setCollapsed(true);
  assert.equal(document.activeElement, c.panelToggle);
  await c.unmount();
});

test("collapsing while a sidebar link has focus also moves focus to the pill's toggle", async () => {
  const c = await mountChrome();
  c.sidebarLink.focus();
  await c.setCollapsed(true);
  assert.equal(document.activeElement, c.panelToggle);
  await c.unmount();
});

test("expanding from the pill moves focus back to the sidebar's collapse button", async () => {
  const c = await mountChrome();
  await c.setCollapsed(true);
  c.panelSearch.focus();
  await c.setCollapsed(false);
  assert.equal(document.activeElement, c.sidebarToggle);
  await c.unmount();
});

test("focus that had fallen to the body is placed on the visible toggle", async () => {
  const c = await mountChrome();
  (document.activeElement as HTMLElement | null)?.blur();
  await c.setCollapsed(true);
  assert.equal(document.activeElement, c.panelToggle);
  await c.unmount();
});

test("focus elsewhere on the page is left alone", async () => {
  const c = await mountChrome();
  c.contentLink.focus();
  await c.setCollapsed(true);
  assert.equal(document.activeElement, c.contentLink);
  await c.setCollapsed(false);
  assert.equal(document.activeElement, c.contentLink);
  await c.unmount();
});

test("attribute changes on the toggle buttons alone do not move focus", async () => {
  const c = await mountChrome();
  c.sidebarToggle.focus();
  await act(async () => {
    c.panelToggle.setAttribute("data-collapsed", "true");
    await Promise.resolve();
  });
  assert.equal(document.activeElement, c.sidebarToggle);
  await c.unmount();
});

test("unmounting stops watching the sidebar", async () => {
  const c = await mountChrome();
  await c.unmount();
  c.sidebarToggle.focus();
  document.getElementById("nd-sidebar")?.setAttribute("data-collapsed", "true");
  await Promise.resolve();
  assert.equal(document.activeElement, c.sidebarToggle);
});
