import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { CopyMarkdownButton, copyMarkdown } from "./copy-markdown-button.js";

const MARKDOWN_URL = "/docs/code-server/termux.md";

// The messages Chrome gave in production for refused clipboard writes.
const REFUSALS = [
  "Document is not focused.",
  "Failed to execute 'write' on 'Clipboard': Invalid Blob types.",
  "Failed to execute 'write' on 'Clipboard': The Clipboard API has been blocked because of a permissions policy applied to the current document.",
];
const POLICY_REFUSAL = REFUSALS[2] ?? "";

class ClipboardItemStub {
  constructor(readonly items: Record<string, Promise<string>>) {}
}

type Write = (items: ClipboardItemStub[]) => Promise<void>;

function stubClipboard(
  t: TestContext,
  write: Write,
  response: () => Promise<Response> = async () => new Response("# Termux"),
) {
  t.mock.method(globalThis, "fetch", response);
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: ClipboardItemStub,
    configurable: true,
  });
  Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const readsItem: Write = async (items) => void (await items[0]?.items["text/plain"]);

const refuses =
  (message: string): Write =>
  async (items) => {
    await readsItem(items);
    throw new DOMException(message, "NotAllowedError");
  };

// What Chrome does when the ClipboardItem's promise rejects.
const refusesFailedItem: Write = async (items) => {
  try {
    await readsItem(items);
  } catch {
    throw new DOMException("Invalid Blob types.", "NotAllowedError");
  }
};

// Lets pending promises settle, and an unhandled rejection surface inside the test, which then fails.
const flush = () => act(async () => new Promise((resolve) => setImmediate(resolve)));

async function mountButton(t: TestContext) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let mounted = true;
  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    await act(async () => root.unmount());
    container.remove();
  };
  t.after(unmount);
  await act(async () => root.render(<CopyMarkdownButton markdownUrl={MARKDOWN_URL} />));
  const button = container.querySelector("button");
  assert.ok(button, "the button renders");
  const click = async () => {
    await act(async () => {
      button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
    });
    await flush();
  };
  return { button, click, unmount };
}

test("a successful copy reads Copied Markdown", async (t) => {
  const copied: string[] = [];
  stubClipboard(t, async (items) => void copied.push(await (items[0]?.items["text/plain"] ?? "")));
  const { button, click } = await mountButton(t);
  await click();
  assert.equal(copied.length, 1);
  assert.equal(copied[0], "# Termux");
  assert.equal(button.textContent, "Copied Markdown");
});

for (const message of REFUSALS) {
  test(`a refused write leaves no unhandled rejection and never reads Copied: ${message}`, async (t) => {
    stubClipboard(t, refuses(message));
    const { button, click } = await mountButton(t);
    await click();
    assert.equal(button.textContent, "Copy Markdown");
    assert.equal(button.disabled, false);
  });
}

test("a second click keeps Copied Markdown until that copy settles", async (t) => {
  const pending = deferred<void>();
  let calls = 0;
  stubClipboard(t, async (items) => {
    await readsItem(items);
    calls += 1;
    if (calls > 1) await pending.promise;
  });
  const { button, click } = await mountButton(t);
  await click();
  assert.equal(button.textContent, "Copied Markdown");
  await click();
  // Flipping to Copy and back would make a screen reader announce both.
  assert.equal(button.textContent, "Copied Markdown");
  pending.resolve();
  await flush();
  assert.equal(button.textContent, "Copied Markdown");
});

test("a refusal re-enables the button without waiting for the fetch", async (t) => {
  const response = deferred<Response>();
  stubClipboard(
    t,
    async () => {
      throw new DOMException(POLICY_REFUSAL, "NotAllowedError");
    },
    () => response.promise,
  );
  const { button, click } = await mountButton(t);
  await click();
  assert.equal(button.disabled, false);
  response.resolve(new Response("# Termux"));
  await flush();
  assert.equal(button.textContent, "Copy Markdown");
});

test("a copy that finishes after the button unmounts starts no timer", async (t) => {
  const pending = deferred<void>();
  stubClipboard(t, async (items) => {
    await readsItem(items);
    await pending.promise;
  });
  const { click, unmount } = await mountButton(t);
  await click();
  await unmount();
  const setTimeoutSpy = t.mock.method(window, "setTimeout");
  pending.resolve();
  await flush();
  assert.equal(setTimeoutSpy.mock.calls.filter((call) => call.arguments[1] === 1500).length, 0);
});

test("copyMarkdown resolves true once the markdown is copied", async (t) => {
  stubClipboard(t, readsItem);
  assert.equal(await copyMarkdown(MARKDOWN_URL), true);
});

test("copyMarkdown resolves false when the browser refuses the write", async (t) => {
  for (const message of REFUSALS) {
    stubClipboard(t, refuses(message));
    assert.equal(await copyMarkdown(MARKDOWN_URL), false, message);
  }
});

test("copyMarkdown rejects with an unexpected clipboard error", async (t) => {
  stubClipboard(t, async () => {
    throw new TypeError("clipboard exploded");
  });
  await assert.rejects(copyMarkdown(MARKDOWN_URL), {
    name: "TypeError",
    message: "clipboard exploded",
  });
});

test("copyMarkdown rejects with the fetch error when the browser reports it as a refusal", async (t) => {
  stubClipboard(t, refusesFailedItem, async () => new Response("Not found", { status: 404 }));
  await assert.rejects(copyMarkdown(MARKDOWN_URL), {
    message: `Failed to fetch ${MARKDOWN_URL}: 404`,
  });
});

test("copyMarkdown reports pending while it fetches and writes, and clears it after a refusal", async (t) => {
  stubClipboard(t, refuses(POLICY_REFUSAL));
  const pendingStates: boolean[] = [];
  await copyMarkdown(MARKDOWN_URL, (value) => void pendingStates.push(value));
  assert.deepEqual(pendingStates, [true, false]);
});
