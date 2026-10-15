import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ScrollTable } from "./scroll-table.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom does no layout, so each case pins the wrapper's scroll and client widths.
async function mount(scrollWidth: number, clientWidth: number): Promise<HTMLElement> {
  const proto = HTMLElement.prototype;
  const restore = ["scrollWidth", "clientWidth"].map((key) => {
    const own = Object.getOwnPropertyDescriptor(proto, key);
    return () => (own ? Object.defineProperty(proto, key, own) : delete (proto as never)[key]);
  });
  Object.defineProperty(proto, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => clientWidth });
  const host = document.createElement("div");
  document.body.append(host);
  try {
    await act(async () => {
      createRoot(host).render(
        <ScrollTable>
          <tbody>
            <tr>
              <td>cell</td>
            </tr>
          </tbody>
        </ScrollTable>,
      );
    });
  } finally {
    for (const undo of restore) undo();
  }
  const wrapper = host.firstElementChild;
  assert.ok(wrapper instanceof HTMLElement);
  return wrapper;
}

test("a table wider than its column gets a keyboard-focusable, named scroll region", async () => {
  const wrapper = await mount(1200, 600);
  assert.equal(wrapper.tabIndex, 0);
  assert.equal(wrapper.getAttribute("role"), "region");
  assert.equal(wrapper.getAttribute("aria-label"), "Scrollable table");
  assert.ok(wrapper.querySelector(":scope > table > tbody > tr > td"));
});

test("a table that fits adds no tab stop", async () => {
  const wrapper = await mount(600, 600);
  assert.equal(wrapper.hasAttribute("tabindex"), false);
  assert.equal(wrapper.hasAttribute("role"), false);
  assert.ok(wrapper.classList.contains("overflow-auto"));
});
