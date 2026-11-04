import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { TocSmoothScroll } from "./toc-smooth-scroll.js";

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-motion");
  window.history.replaceState(null, "", "/");
});

async function mount(html: string): Promise<void> {
  document.body.innerHTML = html;
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<TocSmoothScroll />));
}

function spyScroll(): { calls: [string, unknown][]; restore(): void } {
  const proto = Element.prototype;
  const original = proto.scrollIntoView;
  const calls: [string, unknown][] = [];
  proto.scrollIntoView = function (this: Element, options) {
    calls.push([this.id, options]);
  };
  return { calls, restore: () => (proto.scrollIntoView = original) };
}

const click = (selector: string) =>
  document
    .querySelector(selector)
    ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

const PAGE = `
  <nav id="nd-toc"><a href="#install"><span>Install</span></a></nav>
  <details data-inline-toc open><nav><a href="#configure">Configure</a></nav></details>
  <p><a id="body-link" href="#install">see Install</a></p>
  <h2 id="install">Install</h2>
  <h2 id="configure">Configure</h2>`;

test("an entry in either table of contents scrolls smoothly to its heading", async () => {
  const scroll = spyScroll();
  try {
    await mount(PAGE);
    assert.equal(click("#nd-toc a span"), false, "the jump is replaced");
    assert.equal(window.location.hash, "#install");
    assert.equal(click("[data-inline-toc] a"), false);
    assert.equal(window.location.hash, "#configure");
    assert.deepEqual(scroll.calls, [
      ["install", { behavior: "smooth", block: "start" }],
      ["configure", { behavior: "smooth", block: "start" }],
    ]);
  } finally {
    scroll.restore();
  }
});

test("under reduced motion a table of contents entry jumps as a plain link", async () => {
  const scroll = spyScroll();
  try {
    await mount(PAGE);
    document.documentElement.setAttribute("data-motion", "reduced");
    assert.equal(click("#nd-toc a"), true, "the click is left to the browser");
    assert.deepEqual(scroll.calls, []);
  } finally {
    scroll.restore();
  }
});

test("links outside the tables of contents are not taken over", async () => {
  const scroll = spyScroll();
  try {
    await mount(PAGE);
    assert.equal(click("#body-link"), true);
    assert.deepEqual(scroll.calls, []);
  } finally {
    scroll.restore();
  }
});
