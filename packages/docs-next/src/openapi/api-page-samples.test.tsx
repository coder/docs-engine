import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { Document } from "fumadocs-openapi";
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { mountClient } from "../../test/dom.js";
import { ApiPage } from "./api-page.js";
import { withCodeSamples } from "./code-samples.js";

const GROUP = "coder-api-sample";

const operation = withCodeSamples(
  {
    openapi: "3.0.3",
    info: { title: "Coder API", version: "2.0" },
    paths: {
      "/api/v2/buildinfo": {
        get: { summary: "Build info", responses: { "200": { description: "OK" } } },
      },
    },
    components: {},
  },
  "/api/v2/buildinfo",
  "get",
);

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 500)));

async function renderSamples(t: TestContext): Promise<HTMLElement> {
  localStorage.clear();
  sessionStorage.clear();
  return mountSamples(t);
}

function samplesPage(): ReactElement {
  return (
    <FrameworkProvider
      usePathname={() => "/"}
      useParams={() => ({})}
      useRouter={() => ({ push() {}, refresh() {} })}
    >
      <ApiPage
        document="coder"
        showTitle={false}
        operations={[{ path: "/api/v2/buildinfo", method: "get" }]}
        payload={{ bundled: operation as Document }}
      />
    </FrameworkProvider>
  );
}

async function mountSamples(t: TestContext): Promise<HTMLElement> {
  t.after(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  const container = await mountClient(t, samplesPage());
  await settle();
  return container;
}

function tab(container: HTMLElement, label: string): HTMLElement {
  const found = [...container.querySelectorAll<HTMLElement>('[role="tab"]')].find(
    (candidate) => candidate.textContent === label,
  );
  assert.ok(found, `tab ${label}`);
  return found;
}

// Synchronous act: reads the first render after the click, before any promise settles.
function select(container: HTMLElement, label: string): void {
  const trigger = tab(container, label);
  act(() => {
    trigger.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
  });
}

function shownRegion(container: HTMLElement): HTMLElement {
  const regions = [
    ...container.querySelectorAll<HTMLElement>('.coder-sample-tabs [role="tabpanel"]'),
  ].filter((panel) => !panel.hidden);
  assert.equal(regions.length, 1, "one shown panel");
  const [shown] = regions;
  assert.ok(shown);
  return shown;
}

function highlightedTokens(panel: HTMLElement): string {
  return String(panel.querySelectorAll(".line span[style]").length > 0);
}

// These run first: the highlighter is module-level, so later tests would find it already warm.
test("the first synchronous render highlights the visible cURL sample", (t) => {
  localStorage.clear();
  sessionStorage.clear();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  t.after(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
    sessionStorage.clear();
  });
  act(() => root.render(samplesPage()));
  const shown = shownRegion(container);
  assert.equal(
    shown.getAttribute("aria-label") ??
      shown.querySelector("[aria-label]")?.getAttribute("aria-label"),
    "cURL sample",
  );
  assert.equal(highlightedTokens(shown), "true");
});

test("the server renders the samples highlighted, with no suspended placeholder", () => {
  const doc = new DOMParser().parseFromString(renderToString(samplesPage()), "text/html");
  assert.equal(
    String(doc.querySelectorAll('template[id^="B:"]').length),
    "0",
    "pending boundaries",
  );
  const markers = [];
  const walker = doc.createTreeWalker(doc, NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) markers.push(node.nodeValue);
  assert.equal(markers.includes("$?"), false, "no pending Suspense marker");
  const panels = [...doc.querySelectorAll('.coder-sample-tabs [role="tabpanel"]')].filter(
    (panel) => !panel.hasAttribute("hidden"),
  );
  assert.equal(String(panels.length), "1", "one shown panel");
  assert.equal(String((panels[0]?.querySelectorAll(".line span[style]").length ?? 0) > 0), "true");
});

test("a sample tab revisited after it was highlighted is highlighted at the first render", async (t) => {
  const container = await renderSamples(t);
  assert.equal(highlightedTokens(shownRegion(container)), "true", "cURL, the first tab");
  for (const label of ["Python", "Go", "JavaScript"]) {
    await act(async () => {
      tab(container, label).dispatchEvent(
        new MouseEvent("mousedown", { bubbles: true, button: 0 }),
      );
    });
    await settle();
    assert.equal(highlightedTokens(shownRegion(container)), "true", `${label} after settling`);
  }
  for (const label of ["cURL", "Python", "Go", "JavaScript", "cURL"]) {
    select(container, label);
    assert.equal(
      highlightedTokens(shownRegion(container)),
      "true",
      `${label} on the render right after the click`,
    );
  }
});

test("a sample tab never shown yet is highlighted at the first render once the page settled", async (t) => {
  const container = await renderSamples(t);
  select(container, "Go");
  assert.equal(highlightedTokens(shownRegion(container)), "true");
});

test("the inactive sample panels are hidden and keep their accessible names", async (t) => {
  const container = await renderSamples(t);
  const panels = [
    ...container.querySelectorAll<HTMLElement>('.coder-sample-tabs [role="tabpanel"]'),
  ];
  assert.equal(String(panels.length), "4");
  assert.equal(String(panels.filter((panel) => !panel.hidden).length), "1");
  const names = panels.flatMap((panel) =>
    [...panel.querySelectorAll('[role="region"]')].map((region) =>
      region.getAttribute("aria-label"),
    ),
  );
  assert.equal(names.join(","), "cURL sample,JavaScript sample,Python sample,Go sample");
});

test("the chosen sample language is remembered in session and local storage", async (t) => {
  const container = await renderSamples(t);
  select(container, "Python");
  assert.equal(sessionStorage.getItem(GROUP), "python");
  assert.equal(localStorage.getItem(GROUP), "python");
});

test("a language chosen on an earlier visit is the one shown", async (t) => {
  localStorage.setItem(GROUP, "go");
  const container = await mountSamples(t);
  assert.equal(shownRegion(container).getAttribute("aria-labelledby")?.endsWith("go"), true);
  assert.equal(highlightedTokens(shownRegion(container)), "true");
});
test("a refused copy from a sample's code block leaves no unhandled rejection", async (t) => {
  Object.defineProperty(navigator, "clipboard", {
    value: {
      writeText: async () => {
        throw new DOMException(
          "Failed to execute 'writeText' on 'Clipboard': Document is not focused.",
          "NotAllowedError",
        );
      },
    },
    configurable: true,
  });
  const container = await renderSamples(t);
  const button = shownRegion(container).querySelector("figure button");
  assert.ok(button);
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await settle();
  assert.equal(button.getAttribute("data-checked"), null);
});
