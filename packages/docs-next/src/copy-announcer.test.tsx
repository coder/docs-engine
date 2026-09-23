import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { CopyAnnouncer, watchClipboardWrites } from "./copy-announcer.js";

function fakeClipboard(fail = false) {
  const settle = () => (fail ? Promise.reject(new Error("denied")) : Promise.resolve());
  return {
    writeText: (_text: string) => settle(),
    write: (_items: unknown[]) => settle(),
  } as unknown as Clipboard;
}

test("a successful write is announced once, and a failed one as a failure", async () => {
  const heard: string[] = [];
  const ok = fakeClipboard();
  watchClipboardWrites(ok, (m) => heard.push(m));
  await ok.writeText("coder users create");
  await ok.write([]);
  const bad = fakeClipboard(true);
  watchClipboardWrites(bad, (m) => heard.push(m));
  await assert.rejects(bad.writeText("x"), /denied/);
  await Promise.resolve();
  assert.deepEqual(heard, ["Copied to clipboard", "Copied to clipboard", "Copy failed"]);
});

test("the caller still gets the clipboard's own promise result", async () => {
  const clipboard = fakeClipboard();
  watchClipboardWrites(clipboard, () => {});
  assert.equal(await clipboard.writeText("x"), undefined);
});

test("stopping the watch puts the clipboard's methods back", async () => {
  const clipboard = fakeClipboard();
  const { writeText, write } = clipboard;
  const heard: string[] = [];
  const stop = watchClipboardWrites(clipboard, (m) => heard.push(m));
  stop();
  assert.equal(clipboard.writeText, writeText);
  assert.equal(clipboard.write, write);
  await clipboard.writeText("x");
  assert.deepEqual(heard, []);
});

test("stopping the watch on a real Clipboard falls back to the prototype methods", () => {
  class Board {
    writeText() {
      return Promise.resolve();
    }
    write() {
      return Promise.resolve();
    }
  }
  const clipboard = new Board() as unknown as Clipboard;
  watchClipboardWrites(clipboard, () => {})();
  assert.equal(Object.hasOwn(clipboard, "writeText"), false);
  assert.equal(Object.hasOwn(clipboard, "write"), false);
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("the shell's status region says Copied after each copy, and nothing before", async () => {
  const clipboard = fakeClipboard();
  const original = clipboard.writeText;
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
  document.body.innerHTML = '<div id="mount"></div>';
  const root = createRoot(document.getElementById("mount") as HTMLElement);
  await act(async () => root.render(<CopyAnnouncer />));
  const region = document.querySelector('[role="status"]') as HTMLElement;
  assert.equal(region.textContent, "");
  assert.equal(document.querySelectorAll('[role="status"], [aria-live]').length, 1);

  // The region empties at each copy and then fills, so the same words are announced again, once per copy.
  for (let i = 0; i < 2; i++) {
    await act(() => navigator.clipboard.writeText("x"));
    assert.equal(region.textContent, "");
    await act(() => wait(150));
    assert.equal(region.textContent, "Copied to clipboard");
  }

  await act(() => root.unmount());
  assert.equal(navigator.clipboard.writeText, original);
});
