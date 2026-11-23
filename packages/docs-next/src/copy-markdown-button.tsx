"use client";

import { buttonVariants } from "fumadocs-ui/components/ui/button";
import { useCopyButton } from "fumadocs-ui/utils/use-copy-button";
import { Check, Copy } from "lucide-react";
import { type ReactElement, useState } from "react";

// Matches the Open trigger beside it: secondary text, no outline, a filled hover.
const BUTTON_CLASS = `${buttonVariants({ variant: "ghost", size: "sm" })} gap-2 bg-transparent text-fd-muted-foreground [&_svg]:size-3.5 [&_svg]:text-fd-muted-foreground`;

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
  const [checked, onClick] = useCopyButton(async () => {
    const cached = cache.get(markdownUrl);
    if (cached !== undefined) return navigator.clipboard.writeText(cached);
    setLoading(true);
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": fetch(markdownUrl).then(async (res) => {
            if (!res.ok) throw new Error(`Failed to fetch ${markdownUrl}: ${res.status}`);
            const content = await res.text();
            if (process.env.NODE_ENV === "production") cache.set(markdownUrl, content);
            return content;
          }),
        }),
      ]);
    } finally {
      setLoading(false);
    }
  });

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
