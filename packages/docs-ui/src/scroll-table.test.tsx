import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { type ReactNode, act, useState } from "react";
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
function pinWidths(scrollWidth: () => number, clientWidth: () => number): () => void {
  const proto = HTMLElement.prototype;
  const restore = ["scrollWidth", "clientWidth"].map((key) => {
    const own = Object.getOwnPropertyDescriptor(proto, key);
    return () => (own ? Object.defineProperty(proto, key, own) : delete (proto as never)[key]);
  });
  Object.defineProperty(proto, "scrollWidth", { configurable: true, get: scrollWidth });
  Object.defineProperty(proto, "clientWidth", { configurable: true, get: clientWidth });
  return () => {
    for (const undo of restore) undo();
  };
}

async function mount(
  tree: ReactNode,
  scrollWidth = 1200,
  clientWidth = 600,
): Promise<HTMLElement[]> {
  const unpin = pinWidths(
    () => scrollWidth,
    () => clientWidth,
  );
  const host = document.createElement("article");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  try {
    await act(async () => root.render(tree));
  } finally {
    unpin();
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

test("an uncaptioned table doesn't take a name a captioned table already has", async () => {
  const wrappers = await mount(
    <>
      <h2>Ports</h2>
      <ScrollTable>
        <caption>Ports table</caption>
        {body}
      </ScrollTable>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), ["Ports table", "Ports table (2)"]);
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

test("a heading with no text falls back to the table's position on the page", async () => {
  const wrappers = await mount(
    <>
      <h2>Install</h2>
      <ScrollTable>{body}</ScrollTable>
      <h2>
        <svg aria-hidden="true" />
      </h2>
      <ScrollTable>{body}</ScrollTable>
      <h2>Ports</h2>
      <h3> </h3>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), ["Install table", "Table 2", "Table 3"]);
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

test("tables under headings that share text are told apart by their parent section", async () => {
  const wrappers = await mount(
    <>
      <h2>codersdk.Workspace</h2>
      <h3>Properties</h3>
      <ScrollTable>{body}</ScrollTable>
      <h2>codersdk.Template</h2>
      <h3>Properties</h3>
      <ScrollTable>{body}</ScrollTable>
      <h2>Parameters</h2>
      <ScrollTable>{body}</ScrollTable>
      <h2>Parameters</h2>
      <ScrollTable>{body}</ScrollTable>
    </>,
  );
  assert.deepEqual(wrappers.map(accessibleName), [
    "Properties table in codersdk.Workspace",
    "Properties table in codersdk.Template",
    "Parameters table",
    "Parameters table (2)",
  ]);
});

test("naming hundreds of tables on one page stays linear", { timeout: 10_000 }, async () => {
  const sections = Array.from({ length: 700 }, (_, i) => (
    <section key={i}>
      <h2>{`codersdk.Type${i}`}</h2>
      <h3>Properties</h3>
      <ScrollTable>{body}</ScrollTable>
    </section>
  ));
  const wrappers = await mount(<>{sections}</>);
  const names = wrappers.map(accessibleName);
  assert.equal(names.length, 700);
  assert.equal(new Set(names).size, 700);
  assert.equal(names[699], "Properties table in codersdk.Type699");
});

test("a resize adds the region when the table starts to overflow and removes it when it fits", async () => {
  const callbacks: ResizeObserverCallback[] = [];
  const RealResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      callbacks.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  let clientWidth = 1200;
  const resize = (width: number) => {
    clientWidth = width;
    const unpin = pinWidths(
      () => 1200,
      () => clientWidth,
    );
    try {
      act(() => {
        for (const callback of callbacks) callback([], new RealResizeObserver(() => {}));
      });
    } finally {
      unpin();
    }
  };
  try {
    const [wrapper] = await mount(
      <>
        <h2>Settings</h2>
        <ScrollTable>{body}</ScrollTable>
      </>,
      1200,
      1200,
    );
    assert.ok(wrapper);
    assert.equal(wrapper.hasAttribute("role"), false);
    resize(600);
    assert.equal(wrapper.tabIndex, 0);
    assert.equal(wrapper.getAttribute("role"), "region");
    assert.equal(accessibleName(wrapper), "Settings table");
    resize(1200);
    assert.equal(wrapper.hasAttribute("tabindex"), false);
    assert.equal(wrapper.hasAttribute("role"), false);
    assert.equal(accessibleName(wrapper), null);
  } finally {
    globalThis.ResizeObserver = RealResizeObserver;
  }
});

test("a table that mounts before a named one gets a free name and leaves the other's alone", async () => {
  let reveal = () => {};
  function Late() {
    const [shown, setShown] = useState(false);
    reveal = () => setShown(true);
    return shown ? <ScrollTable>{body}</ScrollTable> : null;
  }
  const unpin = pinWidths(
    () => 1200,
    () => 600,
  );
  try {
    const [later] = await mount(
      <>
        <h2>Ports</h2>
        <Late />
        <ScrollTable>{body}</ScrollTable>
      </>,
    );
    assert.ok(later);
    assert.equal(accessibleName(later), "Ports table");
    await act(async () => reveal());
    const wrappers = [...document.querySelectorAll<HTMLElement>("[data-scroll-table]")];
    assert.equal(wrappers.length, 2);
    assert.equal(accessibleName(later), "Ports table");
    assert.deepEqual(wrappers.map(accessibleName), ["Ports table (2)", "Ports table"]);
  } finally {
    unpin();
  }
});

test("a table in a fumadocs tab that opens later keeps every region name unique", async () => {
  const unpin = pinWidths(
    () => 1200,
    () => 600,
  );
  try {
    await mount(
      <>
        <h2>Ports</h2>
        <Tabs items={["Linux", "macOS"]}>
          <Tab value="Linux">No table here.</Tab>
          <Tab value="macOS">
            <ScrollTable>{body}</ScrollTable>
          </Tab>
        </Tabs>
        <ScrollTable>{body}</ScrollTable>
      </>,
    );
    const regions = () => [...document.querySelectorAll<HTMLElement>("[role=region]")];
    assert.deepEqual(regions().map(accessibleName), ["Ports table"]);
    const trigger = [...document.querySelectorAll<HTMLElement>("[role=tab]")].find(
      (tab) => tab.textContent === "macOS",
    );
    assert.ok(trigger);
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    const names = regions().map(accessibleName);
    assert.equal(names.length, 2);
    assert.equal(new Set(names).size, 2);
    assert.equal(names[1], "Ports table");
  } finally {
    unpin();
  }
});
