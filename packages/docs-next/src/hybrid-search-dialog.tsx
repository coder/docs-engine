"use client";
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
} from "fumadocs-ui/components/dialog/search";
import type { DefaultSearchDialogProps } from "fumadocs-ui/components/dialog/search-default";
import { useI18n } from "fumadocs-ui/contexts/i18n";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { createHybridSearchClient } from "./hybrid-search-client.js";

export default function HybridSearchDialog({
  open,
  onOpenChange,
  api = "/api/search",
  delayMs = 100,
  links = [],
}: DefaultSearchDialogProps) {
  const { locale } = useI18n();
  const [search, setSearch] = useState("");
  const client = useMemo(() => createHybridSearchClient(api, { locale }), [api, locale]);
  const state = useSyncExternalStore(
    client.subscribe,
    client.getSnapshot,
    client.getServerSnapshot,
  );

  useEffect(() => () => client.dispose(), [client]);
  useEffect(() => {
    if (open) client.start();
  }, [client, open]);
  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => client.search(search), search.trim() ? delayMs : 0);
    return () => clearTimeout(timer);
  }, [client, delayMs, open, search]);

  const items = useMemo<SearchItemType[] | null>(() => {
    if (!search.trim()) {
      return links.length
        ? links.map(([content, url]) => ({ type: "page", id: url, content, url }))
        : null;
    }
    return (
      state.results?.flatMap((result): SearchItemType[] => {
        // Keep each ranked page followed by its heading/text matches. Native
        // item types supply breadcrumbs, tree lines, indentation and # icons.
        // Next's router supplies basePath for both page and section links.
        const matches =
          result.matches ??
          (result.snippet
            ? [
                {
                  id: "snippet",
                  type: "text" as const,
                  content: result.snippet,
                  url: result.url,
                },
              ]
            : []);
        return [
          {
            type: "page",
            id: result.pageId,
            url: result.pageUrl ?? result.url.split("#")[0] ?? result.url,
            content: result.title,
            breadcrumbs: result.breadcrumbs,
          },
          ...matches.map((match) => ({
            ...match,
            id: JSON.stringify([result.pageId, match.type, match.id]),
          })),
        ];
      }) ?? null
    );
  }, [links, search, state.results]);

  return (
    <SearchDialog
      open={open}
      onOpenChange={onOpenChange}
      search={search}
      onSearchChange={(value) => {
        // Invalidate the previous embedding immediately, including the brief
        // debounce window before the next query is sent to the worker.
        client.search("");
        setSearch(value);
      }}
      isLoading={state.isLoading}
    >
      <SearchDialogOverlay />
      <SearchDialogContent
        data-search-mode={state.mode}
        data-semantic-status={state.semanticStatus}
      >
        <SearchDialogHeader>
          <SearchDialogIcon />
          <SearchDialogInput />
          <SearchDialogClose />
        </SearchDialogHeader>
        <SearchDialogList
          items={items}
          Item={(props) => (
            <SearchDialogListItem
              {...props}
              className={props.item.type === "text" ? "[&>div:last-child]:line-clamp-2" : undefined}
              renderMarkdown={(value) => value}
            />
          )}
        />
        {(state.semanticStatus === "loading" || state.error) && (
          <SearchDialogFooter className="text-xs text-fd-muted-foreground">
            <output>{state.error ?? "Loading semantic search…"}</output>
          </SearchDialogFooter>
        )}
      </SearchDialogContent>
    </SearchDialog>
  );
}
