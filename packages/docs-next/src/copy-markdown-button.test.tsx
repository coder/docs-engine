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

class ClipboardItemStub {
  constructor(readonly items: Record<string, Promise<string>>) {}
}

type Write = (items: ClipboardItemStub[]) => Promise<void>;

function stubClipboard(t: TestContext, write: Write, response = new Response("# Termux")) {
  t.mock.method(globalThis, "fetch", async () => response);
  Object.defineProperty(globalThis, "ClipboardItem", {
    value: ClipboardItemStub,
    configurable: true,
  });
  Object.defineProperty(navigator, "clipboard", { value: { write }, configurable: true });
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

const noop = () => {};

async function clickCopy(t: TestContext): Promise<HTMLButtonElement> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(<CopyMarkdownButton markdownUrl={MARKDOWN_URL} />));
  const button = container.querySelector("button");
  assert.ok(button, "the button renders");
  await act(async () => {
    button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
  });
  // Lets an unhandled rejection from the click surface inside this test, which then fails.
  await new Promise((resolve) => setImmediate(resolve));
  return button;
}

test("a successful copy reads Copied Markdown", async (t) => {
  const copied: string[] = [];
  stubClipboard(t, async (items) => void copied.push(await (items[0]?.items["text/plain"] ?? "")));
  const button = await clickCopy(t);
  assert.equal(copied.length, 1);
  assert.equal(copied[0], "# Termux");
  assert.equal(button.textContent, "Copied Markdown");
});

for (const message of REFUSALS) {
  test(`a refused write leaves no unhandled rejection and never reads Copied: ${message}`, async (t) => {
    stubClipboard(t, refuses(message));
    const button = await clickCopy(t);
    assert.equal(button.textContent, "Copy Markdown");
    assert.equal(button.disabled, false);
  });
}

test("copyMarkdown resolves true once the markdown is copied", async (t) => {
  stubClipboard(t, readsItem);
  assert.equal(await copyMarkdown(MARKDOWN_URL, noop), true);
});

test("copyMarkdown resolves false when the browser refuses the write", async (t) => {
  for (const message of REFUSALS) {
    stubClipboard(t, refuses(message));
    assert.equal(await copyMarkdown(MARKDOWN_URL, noop), false, message);
  }
});

test("copyMarkdown rejects with an unexpected clipboard error", async (t) => {
  stubClipboard(t, async () => {
    throw new TypeError("clipboard exploded");
  });
  await assert.rejects(copyMarkdown(MARKDOWN_URL, noop), {
    name: "TypeError",
    message: "clipboard exploded",
  });
});

test("copyMarkdown rejects with the fetch error when the browser reports it as a refusal", async (t) => {
  stubClipboard(t, refusesFailedItem, new Response("Not found", { status: 404 }));
  await assert.rejects(copyMarkdown(MARKDOWN_URL, noop), {
    message: `Failed to fetch ${MARKDOWN_URL}: 404`,
  });
});

test("copyMarkdown shows loading while it fetches and clears it after a refusal", async (t) => {
  stubClipboard(t, refuses(REFUSALS[0] ?? ""));
  const loading: boolean[] = [];
  await copyMarkdown(MARKDOWN_URL, (value) => void loading.push(value));
  assert.deepEqual(loading, [true, false]);
});
