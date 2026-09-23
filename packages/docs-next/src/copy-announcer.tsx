"use client";

import { type ReactElement, useEffect, useState } from "react";

const COPIED = "Copied to clipboard";
const FAILED = "Copy failed";
const METHODS = ["writeText", "write"] as const;

/**
 * Reports every clipboard write through `announce` once it settles. The copy
 * buttons on a page (code blocks, Copy Markdown, heading anchors) are
 * Fumadocs', which only swap an icon; the clipboard is the one place all of
 * them pass through. Returns a function that puts the original methods back.
 */
export function watchClipboardWrites(
  clipboard: Clipboard,
  announce: (message: string) => void,
): () => void {
  const saved = METHODS.map((name) => {
    const own = Object.getOwnPropertyDescriptor(clipboard, name);
    const original = clipboard[name] as (...args: unknown[]) => Promise<void>;
    Object.defineProperty(clipboard, name, {
      configurable: true,
      writable: true,
      value(this: Clipboard, ...args: unknown[]) {
        const result = original.apply(this, args);
        result.then(
          () => announce(COPIED),
          () => announce(FAILED),
        );
        return result;
      },
    });
    return { name, own };
  });
  return () => {
    for (const { name, own } of saved) {
      if (own) Object.defineProperty(clipboard, name, own);
      else delete (clipboard as Partial<Clipboard>)[name];
    }
  };
}

/**
 * The page's one polite status region, announcing "Copied to clipboard" (or
 * "Copy failed") after each copy. The region is emptied first so a second copy
 * of the same kind is announced again, and emptied afterwards so the message
 * is not found later by someone reading the page.
 */
export function CopyAnnouncer(): ReactElement {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!navigator.clipboard) return;
    const timers: number[] = [];
    const clear = () => {
      for (const t of timers.splice(0)) window.clearTimeout(t);
    };
    const stop = watchClipboardWrites(navigator.clipboard, (next) => {
      clear();
      setMessage("");
      timers.push(
        window.setTimeout(() => setMessage(next), 100),
        window.setTimeout(() => setMessage(""), 5000),
      );
    });
    return () => {
      stop();
      clear();
    };
  }, []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: screen readers announce an explicit role="status" more reliably than <output>'s implicit one
    <div role="status" className="sr-only">
      {message}
    </div>
  );
}
