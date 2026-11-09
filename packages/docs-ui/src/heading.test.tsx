import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { type ReactNode, act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { Heading } from "./heading.js";

const mounted: { root: Root; host: HTMLElement }[] = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
  document.documentElement.removeAttribute("data-motion");
  window.history.replaceState(null, "", "/");
});

async function mount(tree: ReactNode): Promise<HTMLElement> {
  const host = document.createElement("article");
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => root.render(tree));
  return host;
}

function anchorOf(host: HTMLElement): HTMLAnchorElement {
  const anchor = host.querySelector<HTMLAnchorElement>("[data-heading-anchor]");
  assert.ok(anchor, "the heading has a # link");
  return anchor;
}

// Name from content: the element's text, with no ARIA naming to override it.
function accessibleName(element: Element): string {
  assert.equal(
    [...element.querySelectorAll("*"), element].some((node) =>
      [...node.attributes].some((attribute) => attribute.name.startsWith("aria-")),
    ),
    false,
    "no ARIA attributes",
  );
  return element.textContent ?? "";
}

// Spies on scrollIntoView for one test and reports each call's options.
function spyScroll(): { calls: (ScrollIntoViewOptions | boolean | undefined)[]; restore(): void } {
  const proto = Element.prototype;
  const original = proto.scrollIntoView;
  const calls: (ScrollIntoViewOptions | boolean | undefined)[] = [];
  proto.scrollIntoView = function (options) {
    calls.push(options);
  };
  return { calls, restore: () => (proto.scrollIntoView = original) };
}

const click = (element: Element, init: MouseEventInit = {}) =>
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...init }));

test("the heading is plain text and a # link beside it is named by hidden text", async () => {
  const host = await mount(
    <Heading as="h2" id="coder-workspaces">
      Coder <code>Workspaces</code>
    </Heading>,
  );
  const heading = host.querySelector("h2#coder-workspaces");
  assert.ok(heading);
  assert.equal(heading.querySelector("a, button"), null, "the heading holds no control");
  assert.equal(accessibleName(heading), "Coder Workspaces", "the heading's name is its text");
  const anchor = anchorOf(host);
  assert.equal(heading.nextElementSibling, anchor, "the # link follows the heading");
  assert.ok(anchor.parentElement?.hasAttribute("data-heading"));
  assert.equal(anchor.getAttribute("href"), "#coder-workspaces");
  assert.equal(accessibleName(anchor), "Coder Workspaces");
  assert.ok(anchor.querySelector(":scope > span.sr-only"), "the name is visually hidden text");
  assert.equal(anchor.title, "Link to this section", "the tooltip doesn't repeat the name");
});

test("textLink makes the heading text a link to the section as well", async () => {
  const host = await mount(
    <Heading as="h3" id="install" textLink>
      Install
    </Heading>,
  );
  const links = [...host.querySelectorAll("a")];
  assert.deepEqual(
    links.map((link) => link.getAttribute("href")),
    ["#install", "#install"],
  );
  assert.equal(host.querySelector("h3 > a")?.textContent, "Install");
  assert.equal(accessibleName(anchorOf(host)), "Install");
});

test("a heading without an id renders with no link", async () => {
  const host = await mount(<Heading as="h2">Untitled</Heading>);
  assert.equal(host.querySelector("h2")?.textContent, "Untitled");
  assert.equal(host.querySelector("a"), null);
});

test("each heading's # link is named after its own heading", async () => {
  const host = await mount(
    <>
      <Heading as="h2" id="one">
        One
      </Heading>
      <Heading as="h2" id="two">
        Two
      </Heading>
    </>,
  );
  const names = [...host.querySelectorAll("[data-heading-anchor]")].map(accessibleName);
  assert.deepEqual(names, ["One", "Two"]);
});

test("clicking the # link scrolls smoothly to the heading and updates the URL", async () => {
  const scroll = spyScroll();
  try {
    const host = await mount(
      <Heading as="h2" id="next-steps">
        Next steps
      </Heading>,
    );
    const hashChanges: string[] = [];
    const onHashChange = (event: HashChangeEvent) => hashChanges.push(event.newURL);
    window.addEventListener("hashchange", onHashChange);
    const followed = click(anchorOf(host));
    window.removeEventListener("hashchange", onHashChange);
    assert.equal(followed, false, "the default jump is replaced");
    assert.equal(window.location.hash, "#next-steps");
    assert.deepEqual(hashChanges, [window.location.href], "hashchange listeners still hear it");
    assert.deepEqual(scroll.calls, [{ behavior: "smooth", block: "start" }]);

    const entries = window.history.length;
    click(anchorOf(host));
    assert.equal(window.history.length, entries, "a second click adds no history entry");
    assert.equal(scroll.calls.length, 2, "a second click scrolls back to the heading");
  } finally {
    scroll.restore();
  }
});

test("under reduced motion the # link jumps with the browser's own navigation", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  const scroll = spyScroll();
  try {
    const host = await mount(
      <Heading as="h2" id="next-steps">
        Next steps
      </Heading>,
    );
    assert.equal(click(anchorOf(host)), true, "the click is left to the browser");
    assert.deepEqual(scroll.calls, []);
  } finally {
    scroll.restore();
  }
});

test("a modified click on the # link is left to the browser", async () => {
  const scroll = spyScroll();
  try {
    const host = await mount(
      <Heading as="h2" id="next-steps">
        Next steps
      </Heading>,
    );
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      assert.equal(click(anchorOf(host), init), true, JSON.stringify(init));
    }
    assert.deepEqual(scroll.calls, []);
  } finally {
    scroll.restore();
  }
});
