import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { ScrollTable } from "./scroll-table.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
});

const body = (
  <tbody>
    <tr>
      <td>cell</td>
    </tr>
  </tbody>
);

// jsdom does no layout, so each case pins every element's scroll and client widths.
async function mount(
  tree: ReactNode,
  scrollWidth = 1200,
  clientWidth = 600,
): Promise<HTMLElement[]> {
  const proto = HTMLElement.prototype;
  const restore = ["scrollWidth", "clientWidth"].map((key) => {
    const own = Object.getOwnPropertyDescriptor(proto, key);
    return () => (own ? Object.defineProperty(proto, key, own) : delete (proto as never)[key]);
  });
  Object.defineProperty(proto, "scrollWidth", { configurable: true, get: () => scrollWidth });
  Object.defineProperty(proto, "clientWidth", { configurable: true, get: () => clientWidth });
  const host = document.createElement("article");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  try {
    await act(async () => root.render(tree));
  } finally {
    for (const undo of restore) undo();
  }
  return [...host.querySelectorAll<HTMLElement>("div:has(> table)")];
}

function accessibleName(region: HTMLElement): string | null {
  const labelledBy = region.getAttribute("aria-labelledby");
  if (labelledBy) return document.getElementById(labelledBy)?.textContent ?? null;
  return region.getAttribute("aria-label");
}

test("a table wider than its column gets a keyboard-focusable scroll region", async () => {
  const [wrapper] = await mount(
    <>
      <h2>Settings</h2>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.ok(wrapper);
  assert.equal(wrapper.tabIndex, 0);
  assert.equal(wrapper.getAttribute("role"), "region");
  assert.ok(wrapper.querySelector(":scope > table > tbody > tr > td"));
});

test("a table that fits adds no tab stop, role or name", async () => {
  const [wrapper] = await mount(<ScrollTable>{body}</ScrollTable>, 600, 600);
  assert.ok(wrapper);
  assert.equal(wrapper.hasAttribute("tabindex"), false);
  assert.equal(wrapper.hasAttribute("role"), false);
  assert.equal(accessibleName(wrapper), null);
  assert.ok(wrapper.classList.contains("overflow-auto"));
});

test("a captioned table's region is labelled by its caption, given an id if it has none", async () => {
  const [wrapper] = await mount(
    <>
      <h2>Settings</h2>
      <ScrollTable>
        <caption>Server flags</caption>
        {body}
      </ScrollTable>
    </>,
  );
  assert.ok(wrapper);
  const caption = wrapper.querySelector("caption");
  assert.ok(caption?.id);
  assert.equal(wrapper.getAttribute("aria-labelledby"), caption.id);
  assert.equal(wrapper.hasAttribute("aria-label"), false);
  assert.equal(accessibleName(wrapper), "Server flags");
});

test("an uncaptioned table is named after the closest heading before it", async () => {
  const wrappers = await mount(
    <>
      <h2>Install</h2>
      {/* The rendered heading shape: a self-link, then a copy button with screen-reader text. */}
      <h3 id="flags">
        <a href="#flags">Server flags</a>
        <button type="button">
          <span className="sr-only">Copy Anchor Link</span>
        </button>
      </h3>
      <p>Some text.</p>
      <ScrollTable>{body}</ScrollTable>
      <h4>Environment</h4>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), ["Server flags table", "Environment table"]);
});

test("tables under the same heading get distinct names", async () => {
  const wrappers = await mount(
    <>
      <h2>Ports</h2>
      <ScrollTable>{body}</ScrollTable>
      <ScrollTable>{body}</ScrollTable>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), [
    "Ports table",
    "Ports table (2)",
    "Ports table (3)",
  ]);
});

test("tables with no heading before them are numbered by position on the page", async () => {
  const wrappers = await mount(
    <>
      <ScrollTable>{body}</ScrollTable>
      <ScrollTable>{body}</ScrollTable>
      <h2>Later</h2>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), ["Table 1", "Table 2", "Later table"]);
});

test("a heading that already ends in the word table is not given a second one", async () => {
  const wrappers = await mount(
    <>
      <h2>Wide table</h2>
      <ScrollTable>{body}</ScrollTable>
      <ScrollTable>{body}</ScrollTable>
      <h2>Port forwarding TABLE</h2>
      <ScrollTable>{body}</ScrollTable>
      <h2>Notable</h2>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), [
    "Wide table",
    "Wide table (2)",
    "Port forwarding TABLE",
    "Notable table",
  ]);
});
