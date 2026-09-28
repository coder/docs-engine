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
  SearchDialogListItem,
  SearchDialogOverlay,
  type SearchItemType,
  useSearchList,
} from "fumadocs-ui/components/dialog/search";
import type { DefaultSearchDialogProps } from "fumadocs-ui/components/dialog/search-default";
import { useI18n } from "fumadocs-ui/contexts/i18n";
import { createContext, use, useId, useLayoutEffect, useMemo, useState } from "react";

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
    <SearchDialogListItem
      item={item}
      onClick={onClick}
      id={id}
      role="option"
      aria-selected={selected}
      tabIndex={-1}
    />
  );
}

function renderOption(props: { item: SearchItemType; onClick: () => void }) {
  return <SearchOption {...props} />;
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
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: string;
  onSearchChange: (value: string) => void;
  isLoading?: boolean;
  items: SearchItemType[] | null;
  footer?: DefaultSearchDialogProps["footer"];
}) {
  const listId = useId();
  const [activeOption, setActiveOption] = useState<string | null>(null);
  const expanded = items !== null && items.length > 0;
  return (
    <SearchDialog
      open={open}
      onOpenChange={onOpenChange}
      search={search}
      onSearchChange={onSearchChange}
      isLoading={isLoading}
    >
      <SearchDialogOverlay />
      <SearchDialogContent>
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput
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
