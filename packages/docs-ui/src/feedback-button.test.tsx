import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { FeedbackButton } from "./feedback-button.js";
import { resetVersionsDocumentCache } from "./versions-document-client.js";

function fetchWith(feedback: unknown): typeof fetch {
  return async () =>
    new Response(JSON.stringify({ schemaVersion: 1, lines: [], banner: null, feedback }), {
      status: 200,
    });
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  resetVersionsDocumentCache();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(fetchImpl: typeof fetch) {
  await act(async () => {
    root.render(<FeedbackButton versionsUrl="/docs/versions.json" fetchImpl={fetchImpl} />);
  });
  await act(async () => {});
}

test("renders nothing when feedback is off, absent, malformed or the fetch fails", async () => {
  for (const feedback of [
    { enabled: false, muted: [], message: "Paused." },
    null,
    { enabled: "yes" },
  ]) {
    resetVersionsDocumentCache();
    await render(fetchWith(feedback));
    assert.equal(container.innerHTML, "");
  }
  resetVersionsDocumentCache();
  await render(async () => new Response("no", { status: 500 }));
  assert.equal(container.innerHTML, "");
});

test("renders a Feedback button when feedback is enabled", async () => {
  await render(fetchWith({ enabled: true, muted: [], message: null }));
  const button = container.querySelector("button");
  assert.equal(button?.textContent?.trim(), "Feedback");
  assert.equal(button?.getAttribute("type"), "button");
});

test("a click focuses and scrolls to the feedback row", async () => {
  const target = document.createElement("section");
  target.id = "docs-feedback";
  target.tabIndex = -1;
  document.body.appendChild(target);
  const scrolls: unknown[] = [];
  const original = window.Element.prototype.scrollIntoView;
  window.Element.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
    scrolls.push(arg);
  };
  try {
    await render(fetchWith({ enabled: true, muted: [], message: null }));
    const button = container.querySelector("button");
    assert.ok(button);
    await act(async () => {
      button.click();
    });
    assert.equal(document.activeElement?.id, "docs-feedback");
    assert.equal(scrolls.length, 1);
  } finally {
    window.Element.prototype.scrollIntoView = original;
    target.remove();
  }
});

test("a click scrolls without animation when the reader prefers reduced motion", async () => {
  const target = document.createElement("section");
  target.id = "docs-feedback";
  target.tabIndex = -1;
  document.body.appendChild(target);
  document.documentElement.setAttribute("data-motion", "reduced");
  const behaviors: unknown[] = [];
  const original = window.Element.prototype.scrollIntoView;
  window.Element.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
    behaviors.push(typeof arg === "object" ? arg.behavior : undefined);
  };
  try {
    await render(fetchWith({ enabled: true, muted: [], message: null }));
    const button = container.querySelector("button");
    assert.ok(button);
    await act(async () => {
      button.click();
    });
    assert.equal(behaviors[0], "auto");
  } finally {
    document.documentElement.removeAttribute("data-motion");
    window.Element.prototype.scrollIntoView = original;
    target.remove();
  }
});

test("a click with no feedback row on the page does nothing", async () => {
  await render(fetchWith({ enabled: true, muted: [], message: null }));
  const button = container.querySelector("button");
  assert.ok(button);
  await act(async () => {
    button.click();
  });
  assert.equal(document.activeElement === document.body, true);
});
