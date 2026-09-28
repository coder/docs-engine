import assert from "node:assert/strict";
import test from "node:test";
import type { TOCItemType } from "fumadocs-core/toc";
import { TOCProvider } from "fumadocs-ui/components/toc";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { TableOfContents, currentHeading, landingOffset } from "./table-of-contents.js";

test("landingOffset is the heading's top less its scroll margin, clamped to the page", () => {
  assert.equal(landingOffset(1500, 112, 3200), 1388);
  // Above the top of the page: a jump lands at 0.
  assert.equal(landingOffset(50, 112, 3200), 0);
  // Past the last scroll position: a jump lands at the bottom of the page.
  assert.equal(landingOffset(3900, 112, 3200), 3200);
});

test("currentHeading is the last heading a click would have landed at or above the offset", () => {
  const targets = [
    { id: "install", target: 500 },
    { id: "configure", target: 1500 },
    { id: "flags", target: 2200 },
  ];
  assert.equal(currentHeading(targets, 0), undefined, "nothing before the first heading");
  assert.equal(currentHeading(targets, 498), undefined);
  assert.equal(currentHeading(targets, 500), "install");
  assert.equal(currentHeading(targets, 1498), "install", "the next heading is still ahead");
  // A landing can come to rest up to a pixel short of the measured top.
  assert.equal(currentHeading(targets, 1499), "configure");
  assert.equal(currentHeading(targets, 9000), "flags");
  assert.equal(currentHeading([], 100), undefined);
});

test("among headings that all land at the bottom, the URL fragment's wins, else the last", () => {
  // The last two headings sit in the final window-height of the page, so a
  // jump to either lands at 3200.
  const targets = [
    { id: "install", target: 500 },
    { id: "configure", target: 1500 },
    { id: "flags", target: 3200 },
    { id: "support", target: 3200 },
  ];
  assert.equal(currentHeading(targets, 3200), "support");
  assert.equal(currentHeading(targets, 3200, "flags"), "flags");
  assert.equal(currentHeading(targets, 3200, "support"), "support");
  // A fragment naming a heading that does not land here changes nothing.
  assert.equal(currentHeading(targets, 3200, "install"), "support");
  assert.equal(currentHeading(targets, 3200, "elsewhere"), "support");
  // Away from the tie, the fragment is ignored: the reader has scrolled on.
  assert.equal(currentHeading(targets, 2000, "flags"), "configure");
});

// The stand-in page: four headings at fixed document offsets on a page that
// scrolls to 3200 (a 4000px document in an 800px window). The last two sit
// past the furthest scroll position, so a jump to either can only land at the
// bottom of the page.
const toc: TOCItemType[] = [
  { title: "Install", url: "#install", depth: 2 },
  { title: "Configure", url: "#configure", depth: 2 },
  { title: "Flags", url: "#flags", depth: 3 },
  { title: "Support", url: "#support", depth: 2 },
];
const headingTops: Record<string, number> = {
  install: 500,
  configure: 1500,
  flags: 3900,
  support: 3950,
};

/** Mounts the list over the stand-in page and returns a scroller and a reader. */
async function mountList() {
  let scrollY = 0;
  Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
  Object.defineProperty(window, "scrollY", { get: () => scrollY, configurable: true });
  Object.defineProperty(document.documentElement, "scrollHeight", {
    value: 4000,
    configurable: true,
  });
  document.body.innerHTML = "";
  window.history.replaceState(null, "", window.location.pathname);
  for (const [id, top] of Object.entries(headingTops)) {
    const heading = document.createElement("h2");
    heading.id = id;
    heading.getBoundingClientRect = () => ({ top: top - scrollY }) as DOMRect;
    document.body.append(heading);
  }
  const mount = document.createElement("div");
  document.body.append(mount);
  const root = createRoot(mount);
  await act(async () => {
    root.render(
      <TOCProvider toc={toc}>
        <TableOfContents />
      </TOCProvider>,
    );
  });
  return {
    async scrollTo(y: number) {
      scrollY = y;
      await act(async () => {
        window.dispatchEvent(new Event("scroll"));
        // The list recomputes on the next animation frame (a timer in jsdom).
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    },
    /** A click on an entry: the fragment changes (and the page may not move). */
    async click(id: string) {
      await act(async () => {
        window.location.hash = `#${id}`;
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    },
    active: () =>
      [...mount.querySelectorAll<HTMLAnchorElement>("#nd-toc a[data-active='true']")].map((a) =>
        a.getAttribute("href"),
      ),
    current: () =>
      [...mount.querySelectorAll<HTMLAnchorElement>("#nd-toc a[aria-current]")].map(
        (a) => `${a.getAttribute("href")} ${a.getAttribute("aria-current")}`,
      ),
    nav: () => mount.querySelector("nav#nd-toc"),
    entries: () =>
      [...mount.querySelectorAll<HTMLAnchorElement>("#nd-toc a[href^='#']")].map((a) =>
        a.getAttribute("href"),
      ),
    unmount: () => act(() => root.unmount()),
  };
}

test("the list renders every heading and highlights nothing before the first is reached", async () => {
  const list = await mountList();
  assert.deepEqual(list.entries(), ["#install", "#configure", "#flags", "#support"]);
  assert.deepEqual(list.active(), []);
  await list.unmount();
});

test("exactly one entry is highlighted: the heading a click would jump to", async () => {
  const list = await mountList();
  // Reading Install's body, with Configure's heading on screen further down:
  // Install stays current until Configure itself reaches the top.
  await list.scrollTo(900);
  assert.deepEqual(list.active(), ["#install"]);
  await list.scrollTo(1498);
  assert.deepEqual(list.active(), ["#install"]);
  await list.scrollTo(1500);
  assert.deepEqual(list.active(), ["#configure"]);
  // Scrolling back up hands the highlight back the same way.
  await list.scrollTo(700);
  assert.deepEqual(list.active(), ["#install"]);
  await list.scrollTo(0);
  assert.deepEqual(list.active(), []);
  await list.unmount();
});

test("at the bottom of the page the last heading is current even though it never reaches the top", async () => {
  const list = await mountList();
  await list.scrollTo(3100);
  assert.deepEqual(list.active(), ["#configure"]);
  await list.scrollTo(3200);
  assert.deepEqual(list.active(), ["#support"]);
  await list.unmount();
});

test("a click on an entry that lands at the bottom highlights that entry, not the last", async () => {
  const list = await mountList();
  await list.scrollTo(3200);
  assert.deepEqual(list.active(), ["#support"]);
  // Already at the bottom, the click changes only the fragment.
  await list.click("flags");
  assert.deepEqual(list.active(), ["#flags"]);
  // Scrolling away drops the preference; coming back without a click restores
  // the fragment's entry, since the reader did ask for it.
  await list.scrollTo(2000);
  assert.deepEqual(list.active(), ["#configure"]);
  await list.scrollTo(3200);
  assert.deepEqual(list.active(), ["#flags"]);
  await list.unmount();
});

test("under reduced motion, the list scrolls instantly instead of smoothly", async () => {
  const calls: ScrollToOptions[] = [];
  const originalScrollTo = window.Element.prototype.scrollTo;
  function stubScrollTo(options?: ScrollToOptions): void;
  function stubScrollTo(x: number, y: number): void;
  function stubScrollTo(x?: number | ScrollToOptions): void {
    if (x && typeof x === "object") calls.push(x);
  }
  window.Element.prototype.scrollTo = stubScrollTo;
  document.documentElement.setAttribute("data-motion", "reduced");
  try {
    const list = await mountList();
    calls.length = 0; // drop the initial, always-instant call
    await list.scrollTo(1500);
    assert.ok(calls.length > 0, "the active entry change scrolled the list");
    assert.equal(calls.at(-1)?.behavior, "instant");
    await list.unmount();
  } finally {
    document.documentElement.removeAttribute("data-motion");
    window.Element.prototype.scrollTo = originalScrollTo;
  }
});

test("the list is the On this page navigation, with the heading text inside it", async () => {
  const list = await mountList();
  const nav = list.nav();
  assert.equal(nav?.getAttribute("aria-label"), "On this page");
  assert.equal(nav?.querySelector("#toc-title")?.textContent, "On this page");
  assert.equal(nav?.querySelectorAll("a[href^='#']").length, toc.length);
  await list.unmount();
});

test("aria-current marks the highlighted entry and moves with it", async () => {
  const list = await mountList();
  assert.deepEqual(list.current(), [], "nothing is current before the first heading");
  await list.scrollTo(900);
  assert.deepEqual(list.current(), ["#install true"]);
  await list.scrollTo(1500);
  assert.deepEqual(list.current(), ["#configure true"]);
  await list.scrollTo(3200);
  await list.click("flags");
  assert.deepEqual(list.current(), ["#flags true"]);
  await list.scrollTo(0);
  assert.deepEqual(list.current(), []);
  await list.unmount();
});
