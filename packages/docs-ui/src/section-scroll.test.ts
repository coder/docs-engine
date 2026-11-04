import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { followSectionLink } from "./section-scroll.js";

afterEach(() => {
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-motion");
  window.history.replaceState(null, "", "/");
});

// Spies on scrollIntoView and reports each call's target and options.
function spyScroll(): { calls: [string, unknown][]; restore(): void } {
  const proto = Element.prototype;
  const original = proto.scrollIntoView;
  const calls: [string, unknown][] = [];
  proto.scrollIntoView = function (this: Element, options) {
    calls.push([this.id, options]);
  };
  return { calls, restore: () => (proto.scrollIntoView = original) };
}

function page(html: string): HTMLAnchorElement {
  document.body.innerHTML = html;
  const link = document.querySelector<HTMLAnchorElement>("a[data-test]");
  assert.ok(link, "the page has the link under test");
  return link;
}

function click(link: HTMLAnchorElement, init: MouseEventInit = {}) {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  return { taken: followSectionLink(event, link), event };
}

test("a same-page section link scrolls smoothly and records the fragment", () => {
  const scroll = spyScroll();
  try {
    const link = page('<a data-test href="#install">Install</a><h2 id="install">Install</h2>');
    const heard: string[] = [];
    const onHashChange = (event: HashChangeEvent) => heard.push(event.newURL);
    window.addEventListener("hashchange", onHashChange);
    const { taken, event } = click(link);
    window.removeEventListener("hashchange", onHashChange);
    assert.equal(taken, true);
    assert.equal(event.defaultPrevented, true);
    assert.equal(window.location.hash, "#install");
    assert.deepEqual(heard, [window.location.href]);
    assert.deepEqual(scroll.calls, [["install", { behavior: "smooth", block: "start" }]]);

    const entries = window.history.length;
    click(link);
    assert.equal(window.history.length, entries, "a repeat click adds no history entry");
    assert.equal(scroll.calls.length, 2, "a repeat click scrolls back to the section");
  } finally {
    scroll.restore();
  }
});

test("reduced motion, modified clicks and other buttons are left to the browser", () => {
  const scroll = spyScroll();
  try {
    const link = page('<a data-test href="#install">Install</a><h2 id="install">Install</h2>');
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { button: 1 }]) {
      assert.equal(click(link, init).taken, false, JSON.stringify(init));
    }
    document.documentElement.setAttribute("data-motion", "reduced");
    const { taken, event } = click(link);
    assert.equal(taken, false);
    assert.equal(event.defaultPrevented, false);
    assert.deepEqual(scroll.calls, []);
  } finally {
    scroll.restore();
  }
});

test("links to another page, a missing id or a hidden section are left to the browser", () => {
  const scroll = spyScroll();
  try {
    for (const html of [
      '<a data-test href="/other#install">x</a><h2 id="install">Install</h2>',
      '<a data-test href="#nowhere">x</a>',
      '<a data-test href="#flags">x</a><div role="tabpanel" data-state="inactive"><h3 id="flags">Flags</h3></div>',
      '<a data-test href="#flags">x</a><details><summary>More</summary><h3 id="flags">Flags</h3></details>',
      '<a data-test href="#flags">x</a><div hidden><h3 id="flags">Flags</h3></div>',
    ]) {
      assert.equal(click(page(html)).taken, false, html);
    }
    assert.deepEqual(scroll.calls, []);
  } finally {
    scroll.restore();
  }
});

test("a percent-encoded fragment finds its section", () => {
  const scroll = spyScroll();
  try {
    const link = page('<a data-test href="#caf%C3%A9">x</a><h2 id="café">Café</h2>');
    assert.equal(click(link).taken, true);
    assert.deepEqual(
      scroll.calls.map(([id]) => id),
      ["café"],
    );
    const entries = window.history.length;
    click(link);
    assert.equal(window.history.length, entries, "the decoded fragment counts as current");
  } finally {
    scroll.restore();
  }
});
