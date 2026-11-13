"use client";
import { useDocsSearch } from "fumadocs-core/search/client";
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
  useSearchList,
} from "fumadocs-ui/components/dialog/search";
import type { DefaultSearchDialogProps } from "fumadocs-ui/components/dialog/search-default";
import { useI18n } from "fumadocs-ui/contexts/i18n";
import {
  createContext,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { focusAfterNavigation, returnFocusTo } from "./return-focus.js";
import { useSearchGoal } from "./search-analytics.js";
import { SearchResultItem } from "./search-markdown.js";

const ActiveOptionContext = createContext<(id: string | null) => void>(() => {});

function SearchOption({ item, onClick }: { item: SearchItemType; onClick: () => void }) {
  const id = useId();
  const { active } = useSearchList();
  const selected = active === item.id;
  const setActiveOption = use(ActiveOptionContext);
  useLayoutEffect(() => {
    if (!selected) return;
    setActiveOption(id);
    return () => setActiveOption(null);
  }, [selected, id, setActiveOption]);
  return (
    <SearchResultItem
      item={item}
      onClick={onClick}
      id={id}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a listbox option inside the combobox pattern; a native <option> cannot live in fumadocs' result list.
      role="option"
      aria-selected={selected}
      tabIndex={-1}
    />
  );
}

function renderOption(props: { item: SearchItemType; onClick: () => void }) {
  return <SearchOption {...props} />;
}

// Fumadocs' own `Empty` fallback now carries `role="status"` too (16.15.14),
// which would duplicate the live region `SearchStatus` already renders.
function NoResults() {
  return <div className="py-12 text-center text-sm text-fd-muted-foreground">No results found</div>;
}

export function searchStatus(
  search: string,
  isLoading: boolean,
  items: SearchItemType[] | null,
): string {
  if (search.trim() === "") return "";
  if (isLoading) return "Searching";
  if (items === null) return "";
  if (items.length === 0) return "No results found";
  return items.length === 1 ? "1 result" : `${items.length} results`;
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
    // text twice and gets announced, matching CopyAnnouncer's pattern.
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
 * Fumadocs' dialog layout with the ARIA 1.2 combobox pattern: the input is a
 * `combobox` that points at the results `listbox` and tracks the highlighted
 * `option` with `aria-activedescendant`, since focus never leaves the input.
 */
export function ComboboxSearchDialog({
  open,
  onOpenChange,
  search,
  onSearchChange,
  isLoading,
  items,
  footer,
  announceDelayMs = 500,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: string;
  onSearchChange: (value: string) => void;
  isLoading?: boolean;
  items: SearchItemType[] | null;
  footer?: DefaultSearchDialogProps["footer"];
  announceDelayMs?: number;
}) {
  const listId = useId();
  const returnFocus = useReturnFocus();
  const { onSelect, ...contentProps } = returnFocus;
  const sendSearchGoal = useSearchGoal(search);
  const [activeOption, setActiveOption] = useState<string | null>(null);
  const expanded = items !== null && items.length > 0;
  return (
    <SearchDialog
      open={open}
      onOpenChange={onOpenChange}
      search={search}
      onSearchChange={onSearchChange}
      isLoading={isLoading}
      onSelect={(item) => {
        sendSearchGoal();
        onSelect(item);
      }}
    >
      <SearchDialogOverlay />
      <SearchDialogContent {...contentProps}>
        <SearchStatus
          message={searchStatus(search, isLoading ?? false, items)}
          search={search}
          delayMs={announceDelayMs}
        />
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- SearchDialogInput already renders an <input>; role="combobox" is the ARIA 1.2 combobox pattern on that input.
            role="combobox"
            aria-label="Search the docs"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={listId}
            aria-activedescendant={expanded && activeOption ? activeOption : undefined}
          />
          <SearchDialogClose />
        </SearchDialogHeader>
        <ActiveOptionContext value={setActiveOption}>
          <SearchDialogList
            id={listId}
            role={expanded ? "listbox" : undefined}
            aria-label={expanded ? "Search results" : undefined}
            items={items}
            Item={renderOption}
            Empty={NoResults}
          />
        </ActiveOptionContext>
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
}: DefaultSearchDialogProps) {
  const { locale } = useI18n();
  const client = staticClient({ from: api, locale });
  const { search, setSearch, query } = useDocsSearch({ client, delayMs });
  const defaultItems = useMemo<SearchItemType[] | null>(
    () =>
      links.length === 0
        ? null
        : links.map(([name, url]) => ({ type: "page", id: name, content: name, url })),
    [links],
  );
  return (
    <ComboboxSearchDialog
      open={open}
      onOpenChange={onOpenChange}
      search={search}
      onSearchChange={setSearch}
      isLoading={query.isLoading}
      items={query.data !== "empty" && query.data ? query.data : defaultItems}
      footer={footer}
    />
  );
}
