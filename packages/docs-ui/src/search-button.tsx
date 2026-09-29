"use client";

import { useSearchContext } from "fumadocs-ui/contexts/search";

/**
 * A button that opens the docs search dialog, showing the hotkey that opens it
 * from the keyboard. Renders nothing when the host disabled search (the
 * provider's `search.enabled: false`), so a page can offer search without
 * knowing whether this deployment has it.
 */
export function SearchButton({ className }: { className?: string }) {
  const { enabled, hotKey, setOpenSearch } = useSearchContext();
  if (!enabled) return null;
  return (
    <button type="button" onClick={() => setOpenSearch(true)} className={className}>
      Search the docs
      {hotKey.length > 0 ? (
        <kbd className="ms-2 inline-flex items-center gap-0.5 rounded border border-fd-border bg-fd-background px-1.5 py-0.5 font-mono text-xs text-fd-muted-foreground">
          {hotKey.map((key, index) => (
            // The display is a fixed list from the provider; the index is its
            // only stable identity.
            // oxlint-disable-next-line react/no-array-index-key -- hotkey list is static
            <span key={index}>{key.display}</span>
          ))}
        </kbd>
      ) : null}
    </button>
  );
}
