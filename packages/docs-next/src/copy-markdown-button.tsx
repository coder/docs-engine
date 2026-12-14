"use client";

import { buttonVariants } from "fumadocs-ui/components/ui/button";
import { Check, Copy } from "lucide-react";
import { type ReactElement, useEffect, useRef, useState } from "react";

// Matches the Open trigger beside it: secondary text, no outline, a filled hover.
const BUTTON_CLASS = `${buttonVariants({ variant: "ghost", size: "sm" })} gap-2 bg-transparent text-fd-muted-foreground [&_svg]:size-3.5 [&_svg]:text-fd-muted-foreground`;

// As long as fumadocs' useCopyButton shows its check.
const COPIED_MS = 1500;

const cache = new Map<string, string>();

/**
 * Copies the page's markdown twin to the clipboard, fetching `markdownUrl`
 * exactly as given.
 */
// Fork of fumadocs-ui 16.19.0 MarkdownCopyButton (layouts/shared/page-actions.tsx) without its BASE_URL prefix.
export function CopyMarkdownButton({
  markdownUrl,
}: {
  /** The page's markdown twin, root-relative and carrying the base path. */
  markdownUrl: string;
}): ReactElement {
  const [isLoading, setLoading] = useState(false);
  const [checked, setChecked] = useState(false);
  const timeoutRef = useRef<number | undefined>(undefined);
  // Set in the effect rather than useRef(true), so StrictMode's remount sets it again.
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timeoutRef.current);
    };
  }, []);

  const onClick = async () => {
    window.clearTimeout(timeoutRef.current);
    const copied = await copyMarkdown(markdownUrl, setLoading);
    if (!mountedRef.current) return;
    setChecked(copied);
    if (copied) timeoutRef.current = window.setTimeout(() => setChecked(false), COPIED_MS);
  };

  return (
    <button
      type="button"
      disabled={isLoading}
      aria-live="polite"
      onClick={onClick}
      className={BUTTON_CLASS}
    >
      {checked ? <Check /> : <Copy />}
      {checked ? "Copied Markdown" : "Copy Markdown"}
    </button>
  );
}

/**
 * Writes the markdown twin to the clipboard. Resolves `true` once it is
 * copied and `false` when the browser refuses the write; rejects with any
 * other error, including a failed fetch, so it still reaches Sentry.
 * `onPending` brackets the fetch and the write, which a cached copy skips.
 */
export async function copyMarkdown(
  markdownUrl: string,
  onPending?: (pending: boolean) => void,
): Promise<boolean> {
  const cached = cache.get(markdownUrl);
  if (cached !== undefined) return refusalToFalse(navigator.clipboard.writeText(cached));
  onPending?.(true);
  const content = fetch(markdownUrl).then(async (res) => {
    if (!res.ok) throw new Error(`Failed to fetch ${markdownUrl}: ${res.status}`);
    const text = await res.text();
    if (process.env.NODE_ENV === "production") cache.set(markdownUrl, text);
    return text;
  });
  const write = (async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": content })]);
    } finally {
      onPending?.(false);
    }
  })();
  return refusalToFalse(
    // The browser reports a failed fetch as its own refusal, so surface the fetch error instead.
    write.catch(async (error: unknown) => {
      await content;
      throw error;
    }),
  );
}

// NotAllowedError covers an unfocused tab, a permissions policy, and a ClipboardItem the browser won't take.
async function refusalToFalse(write: Promise<void>): Promise<boolean> {
  try {
    await write;
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") return false;
    throw error;
  }
}
