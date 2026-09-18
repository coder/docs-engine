import assert from "node:assert/strict";
import test from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import { act } from "react";
import { createRoot } from "react-dom/client";
import HybridSearchDialog from "./hybrid-search-dialog.js";

test("the native dialog upgrades automatically, renders inert text, and preserves keyboard navigation", async (t) => {
  // scroll-into-view-if-needed reads browser viewport globals directly.
  for (const key of ["innerWidth", "innerHeight", "scrollX", "scrollY"] as const) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value: window[key], configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const navigated: string[] = [];
  const closed: boolean[] = [];
  const workers: FakeWorker[] = [];
  const requested: string[] = [];
  class FakeWorker {
    onmessage: Worker["onmessage"] = null;
    onerror: Worker["onerror"] = null;
    semantic = false;
    constructor() {
      workers.push(this);
    }
    terminate() {}
    reply(data: unknown) {
      this.onmessage?.call(this as unknown as Worker, new MessageEvent("message", { data }));
    }
    postMessage(message: { type: string; id?: number; query?: string }) {
      if (message.type === "init") {
        queueMicrotask(() => this.reply({ type: "ready" }));
      } else {
        queueMicrotask(() =>
          this.reply({
            type: "results",
            id: message.id,
            mode: this.semantic ? "hybrid" : "keyword",
            results: [
              {
                pageId: "sso",
                title: this.semantic ? "Hybrid SSO" : '<img src=x onerror="alert(1)">',
                snippet: "<script>alert(1)</script> Configure <your-token>",
                url: "/sso",
                score: 1,
              },
              {
                pageId: "sso-setup",
                title: "SSO setup",
                snippet: "Configure login",
                url: "/sso/setup",
                score: 0.5,
              },
            ],
          }),
        );
      }
    }
  }

  const originalWorker = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  Object.defineProperty(globalThis, "Worker", { value: FakeWorker, configurable: true });
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    requested.push(String(url));
    return Response.json({ format: 1, worker: "assets/worker.js" });
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
    if (originalWorker) Object.defineProperty(globalThis, "Worker", originalWorker);
    else Reflect.deleteProperty(globalThis, "Worker");
  });
  const render = (open: boolean) => (
    <FrameworkProvider
      usePathname={() => "/sso"}
      useParams={() => ({})}
      useRouter={() => ({
        push: (url) => {
          navigated.push(url);
        },
        refresh() {},
      })}
    >
      <HybridSearchDialog
        open={open}
        onOpenChange={(value) => closed.push(value)}
        api="/beta-docs/api/search"
        type="static"
        delayMs={0}
      />
    </FrameworkProvider>
  );
  const flushTimers = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });

  await act(async () => root.render(render(false)));
  assert.deepEqual(requested, [], "does not request an index or model before opening");
  await act(async () => root.render(render(true)));
  await flushTimers();
  assert.equal(workers.length, 1);
  const input = document.querySelector<HTMLInputElement>('input[placeholder="Search"]');
  assert.ok(input, "uses Fumadocs' accessible native input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      input,
      "sso",
    );
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await flushTimers();
  const dialog = document.querySelector('[role="dialog"]');
  assert.ok(dialog);
  assert.equal(dialog.getAttribute("data-search-mode"), "keyword");
  assert.match(dialog.textContent ?? "", /<img src=x onerror="alert\(1\)">/);
  assert.match(dialog.textContent ?? "", /<script>alert\(1\)<\/script> Configure <your-token>/);
  assert.equal(
    dialog.querySelectorAll("img, script").length,
    0,
    "index text is never parsed as markup",
  );

  await act(async () => {
    const worker = workers[0];
    assert.ok(worker);
    worker.semantic = true;
    worker.reply({ type: "semantic-ready" });
  });
  assert.equal(input.value, "sso");
  assert.equal(dialog.getAttribute("data-search-mode"), "hybrid");
  assert.match(dialog.textContent ?? "", /Hybrid SSO/);
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await act(async () => {
    window.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  assert.deepEqual(
    navigated,
    ["/sso/setup"],
    "the native router receives the source-relative link",
  );
  assert.deepEqual(closed, [false]);

  await act(async () => root.render(render(false)));
  await act(async () => root.render(render(true)));
  await flushTimers();
  assert.equal(requested.length, 1, "reopening reuses the loaded model and worker");
  assert.equal(workers.length, 1);
});
