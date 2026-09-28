import assert from "node:assert/strict";
import test from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import { SidebarProvider } from "fumadocs-ui/components/sidebar/base";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { SidebarScrollbar, revealSidebarScrollbar } from "./sidebar-scrollbar.js";

function scrollArea({
  scrollHeight,
  clientHeight,
  scrollTop = 0,
  scrollbar = false,
}: {
  scrollHeight: number;
  clientHeight: number;
  scrollTop?: number;
  scrollbar?: boolean;
}) {
  const root = document.createElement("div");
  const viewport = document.createElement("div");
  root.append(viewport);
  if (scrollbar) {
    const bar = document.createElement("div");
    bar.setAttribute("data-orientation", "vertical");
    root.append(bar);
  }
  Object.defineProperty(viewport, "scrollHeight", { value: scrollHeight });
  Object.defineProperty(viewport, "clientHeight", { value: clientHeight });
  let top = scrollTop;
  const moves: number[] = [];
  Object.defineProperty(viewport, "scrollTop", {
    get: () => top,
    set: (value: number) => {
      top = value;
      moves.push(value);
    },
  });
  return { viewport, moves };
}

test("revealSidebarScrollbar nudges an overflowing viewport and puts it back", async () => {
  const { viewport, moves } = scrollArea({ scrollHeight: 900, clientHeight: 400 });
  assert.equal(revealSidebarScrollbar(viewport), true);
  assert.deepEqual(moves, [1]);
  viewport.dispatchEvent(new Event("scroll"));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  assert.deepEqual(moves, [1, 0]);
});

test("revealSidebarScrollbar nudges upwards at the bottom of the tree", () => {
  const { viewport, moves } = scrollArea({ scrollHeight: 900, clientHeight: 400, scrollTop: 500 });
  assert.equal(revealSidebarScrollbar(viewport), true);
  assert.deepEqual(moves, [499]);
});

test("revealSidebarScrollbar leaves a tree that fits alone", () => {
  const { viewport, moves } = scrollArea({ scrollHeight: 400, clientHeight: 400 });
  assert.equal(revealSidebarScrollbar(viewport), false);
  assert.deepEqual(moves, []);
});

test("revealSidebarScrollbar leaves a scroll area whose scrollbar is already mounted", () => {
  const { viewport, moves } = scrollArea({ scrollHeight: 900, clientHeight: 400, scrollbar: true });
  assert.equal(revealSidebarScrollbar(viewport), false);
  assert.deepEqual(moves, []);
});

test("SidebarScrollbar observes the mobile drawer's viewport, not only the desktop sidebar's", async () => {
  document.body.innerHTML =
    '<div id="mount"></div><aside id="nd-sidebar-mobile"><div data-radix-scroll-area-viewport></div></aside>';
  const observed: Element[] = [];
  class ObservingStub {
    observe(element: Element) {
      observed.push(element);
    }
    unobserve() {}
    disconnect() {}
  }
  const previousResizeObserver = globalThis.ResizeObserver;
  const previousMatchMedia = window.matchMedia;
  globalThis.ResizeObserver = ObservingStub as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: query === "(width < 768px)",
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  let root: Root | undefined;
  try {
    root = createRoot(document.getElementById("mount") as HTMLElement);
    await act(async () =>
      root?.render(
        <FrameworkProvider
          usePathname={() => "/"}
          useRouter={() => ({ push() {}, refresh() {} })}
          useParams={() => ({})}
        >
          <SidebarProvider>
            <SidebarScrollbar />
          </SidebarProvider>
        </FrameworkProvider>,
      ),
    );
    const mobileViewport = document.querySelector(
      "#nd-sidebar-mobile [data-radix-scroll-area-viewport]",
    );
    assert.ok(mobileViewport, "expected the mobile viewport to exist in the test DOM");
    assert.ok(
      observed.includes(mobileViewport),
      "expected the mobile viewport to have been observed",
    );
  } finally {
    await act(async () => root?.unmount());
    globalThis.ResizeObserver = previousResizeObserver;
    window.matchMedia = previousMatchMedia;
  }
});
