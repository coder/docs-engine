"use client";
import { type SearchResult, experimental_useSearch } from "fumadocs-core/search/client";
import { staticClient } from "fumadocs-core/search/client/orama-static";
import {
  SearchDialog,
  SearchDialogClose,
  SearchDialogContent,
  SearchDialogFooter,
  SearchDialogHeader,
  SearchDialogIcon,
  SearchDialogInput,
  SearchDialogList,
  SearchDialogOverlay,
  type SearchItemType,
} from "fumadocs-ui/components/dialog/search";
import type { DefaultSearchDialogProps } from "fumadocs-ui/components/dialog/search-default";
import { useI18n } from "fumadocs-ui/contexts/i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { focusAfterNavigation, returnFocusTo } from "./return-focus.js";
import { ProductLabelsContext, SearchResultItem, renderSearchTable } from "./search-markdown.js";

function renderItem(props: Parameters<typeof SearchResultItem>[0] & { onClick: () => void }) {
  return <SearchResultItem {...props} />;
}

// Fumadocs' own `Empty` fallback carries `role="status"` too, which would
// duplicate the live region `SearchStatus` already renders.
function NoResults() {
  return <div className="py-12 text-center text-sm text-fd-muted-foreground">No results found</div>;
}

/** The number of results a search found, counting each row of a table. */
export function countResults(data: SearchResult | undefined): number | null {
  if (!data) return null;
  return data.items.reduce(
    (count, item) => count + (item.type === "table" ? item.rows.length : 1),
    0,
  );
}

export function searchStatus(search: string, isLoading: boolean, count: number | null): string {
  if (search.trim() === "") return "";
  if (isLoading) return "Searching";
  if (count === null) return "";
  if (count === 0) return "No results found";
  return count === 1 ? "1 result" : `${count} results`;
}

function SearchStatus({
  message,
  search,
  delayMs,
}: {
  message: string;
  /**
   * Included in the effect's dependencies so a repeated message (an
   * unchanged result count after a refined query) still re-announces: React
   * skips an effect whose dependencies are all reference-equal to last time,
   * which `message` alone would be for two different queries with the same
   * count.
   */
  search: string;
  delayMs: number;
}) {
  const [settled, setSettled] = useState("");
  // `search` is a deliberate extra dependency, not read in the body (see the prop's doc comment).
  useEffect(() => {
    // Clear first so a message that repeats verbatim still changes the DOM
    // text twice and gets announced.
    setSettled("");
    const timer = setTimeout(() => setSettled(message), delayMs);
    return () => clearTimeout(timer);
  }, [message, search, delayMs]);
  return (
    <output aria-live="polite" aria-atomic="true" className="sr-only">
      {settled}
    </output>
  );
}

// A click on a button does not focus it in Safari, so the opener is also taken
// from the last pointerdown.
function useReturnFocus() {
  const lastPressed = useRef<HTMLElement | null>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const navigatedItem = useRef<Exclude<SearchItemType, { type: "action" }> | null>(null);
  useEffect(() => {
    const onPointerDown = (event: Event) => {
      const target = event.target instanceof Element ? event.target : null;
      lastPressed.current = target?.closest<HTMLElement>("button, a[href], [tabindex]") ?? null;
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, []);
  return {
    onOpenAutoFocus() {
      const active = document.activeElement;
      returnTo.current =
        active instanceof HTMLElement && active !== document.body ? active : lastPressed.current;
    },
    onSelect(item: SearchItemType) {
      if (item.type !== "action") navigatedItem.current = item;
    },
    onCloseAutoFocus(event: Event) {
      const target = returnTo.current;
      returnTo.current = null;
      const item = navigatedItem.current;
      navigatedItem.current = null;
      // A result was selected: the reader asked to go to that content, so send
      // focus there instead of back into the chrome. The APG dialog pattern
      // returns focus to the invoker unless the workflow makes another target
      // more logical, and a navigation does.
      if (item) {
        event.preventDefault();
        const hash = item.type === "heading" ? item.url.slice(item.url.indexOf("#") + 1) : null;
        focusAfterNavigation(
          () =>
            (hash ? document.getElementById(hash) : null) ??
            document.querySelector<HTMLElement>("#nd-page h1") ??
            document.querySelector<HTMLElement>("#nd-page"),
        );
        return;
      }
      if (!target) return;
      event.preventDefault();
      returnFocusTo(target);
    },
  };
}

/**
 * Fumadocs' dialog layout, which already wires the ARIA 1.2 combobox pattern
 * (the input is a `combobox` that tracks the highlighted `option` of the
 * results `listbox` with `aria-activedescendant`), plus a result-count live
 * region, focus management on close, and results rendered without raw HTML.
 */
export function SearchDialogView({
  open,
  onOpenChange,
  search,
  onSearchChange,
  isLoading,
  data,
  error,
  defaultItems,
  footer,
  announceDelayMs = 500,
  productLabels = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: string;
  onSearchChange: (value: string) => void;
  isLoading?: boolean;
  data?: SearchResult;
  error?: Error;
  defaultItems?: SearchItemType[] | null;
  footer?: DefaultSearchDialogProps["footer"];
  announceDelayMs?: number;
  /** Label each result with its product. @defaultValue `false` */
  productLabels?: boolean;
}) {
  const { onSelect, ...contentProps } = useReturnFocus();
  return (
    <SearchDialog
      open={open}
      onOpenChange={onOpenChange}
      search={search}
      onSearchChange={onSearchChange}
      isLoading={isLoading}
      data={data}
      error={error}
      onSelect={onSelect}
    >
      <SearchDialogOverlay />
      <SearchDialogContent {...contentProps}>
        <SearchStatus
          message={searchStatus(search, isLoading ?? false, countResults(data))}
          search={search}
          delayMs={announceDelayMs}
        />
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput aria-label="Search the docs" />
          <SearchDialogClose />
        </SearchDialogHeader>
        <ProductLabelsContext value={productLabels}>
          <SearchDialogList
            defaultItems={defaultItems}
            Item={renderItem}
            Table={renderSearchTable}
            Empty={NoResults}
          />
        </ProductLabelsContext>
      </SearchDialogContent>
      <SearchDialogFooter>{footer}</SearchDialogFooter>
    </SearchDialog>
  );
}

/**
 * Drop-in replacement for Fumadocs' default search dialog (static Orama
 * client), passed to the provider's `search.SearchDialog` option.
 */
export default function DocsSearchDialog({
  api,
  delayMs,
  links = [],
  footer,
  open,
  onOpenChange,
  productLabels,
}: DefaultSearchDialogProps & { productLabels?: boolean }) {
  const { locale } = useI18n();
  const client = useMemo(() => staticClient({ from: api, locale }), [api, locale]);
  const run = useCallback((query: string) => client.search(query), [client]);
  const { search, onSearchChange, isLoading, data, error } = experimental_useSearch(run, {
    delayMs,
  });
  const defaultItems = useMemo<SearchItemType[] | null>(
    () =>
      links.length === 0
        ? null
        : links.map(([name, url], i) => ({ type: "page", id: `link-${i}`, content: name, url })),
    [links],
  );
  return (
    <SearchDialogView
      open={open}
      onOpenChange={onOpenChange}
      search={search}
      onSearchChange={onSearchChange}
      isLoading={isLoading}
      data={data}
      error={error}
      defaultItems={defaultItems}
      footer={footer}
      productLabels={productLabels}
    />
  );
}
