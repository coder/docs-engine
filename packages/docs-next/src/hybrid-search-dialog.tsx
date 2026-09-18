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
import { createHybridSearchClient, plainSearchText } from "./hybrid-search-client.js";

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
      state.results?.map((result) => ({
        type: "page",
        id: result.pageId,
        // Next's router supplies basePath. These source-relative links must not
        // acquire the manifest's deployment prefix a second time.
        url: result.url,
        content: (
          <>
            <div>{result.title}</div>
            {result.snippet && (
              <p className="mt-1 line-clamp-2 font-normal text-fd-muted-foreground">
                {result.snippet}
              </p>
            )}
          </>
        ),
      })) ?? null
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
          Item={(props) => <SearchDialogListItem {...props} renderMarkdown={plainSearchText} />}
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
