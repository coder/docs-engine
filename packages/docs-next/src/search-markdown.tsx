"use client";
import { type DocsProduct, productForUrl } from "@coder/docs-config/client";
import { createMarkdownRenderer } from "fumadocs-core/content/md";
import { type SearchResultTable, useHighlightQuery } from "fumadocs-core/search/client";
import {
  SearchDialogListItem,
  type SearchItemType,
  useSearch,
} from "fumadocs-ui/components/dialog/search";
import { type ComponentProps, type ReactNode, createContext, useCallback, useContext } from "react";

/** Whether each result names its product; on only where the index holds more than one. */
export const ProductLabelsContext = createContext(false);

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
};

// Raw HTML in index text is never trusted: it becomes text.
function neutralizeHtml(node: MdNode): void {
  if (node.type === "html") node.type = "text";
  for (const child of node.children ?? []) neutralizeHtml(child);
}

function remarkInertHtml() {
  return (tree: MdNode) => neutralizeHtml(tree);
}

// Mirrors the element styling of fumadocs-ui's search dialog markdown
// components (dialog/search.js, 16.19.0), minus raw-HTML and custom elements.
const components = {
  a: "span",
  img: () => null,
  p: (props: ComponentProps<"p">) => <p {...props} className="min-w-0" />,
  strong: (props: ComponentProps<"strong">) => (
    <strong {...props} className="text-fd-accent-foreground font-medium" />
  ),
  code: (props: ComponentProps<"code">) => (
    <code
      {...props}
      className="border rounded-md px-px bg-fd-secondary text-fd-secondary-foreground"
    />
  ),
} as const;

const cellComponents = { ...components, p: (props: ComponentProps<"p">) => <>{props.children}</> };

// No `allowDangerousHtml` and no `rehype-raw`: index text never becomes elements.
const renderer = createMarkdownRenderer({ remarkPlugins: [remarkInertHtml] });

/** Renders an index text as Markdown, without raw HTML or images. */
export function renderSearchMarkdown(content: string): ReactNode {
  return <renderer.Markdown components={components}>{content}</renderer.Markdown>;
}

const CELL_SEPARATOR = /(?<!\\)\|/;

/**
 * The cells of a table row record: a Markdown table of its header row (when
 * its table has one) and the row, so the delimiter is always the second line.
 */
export function parseTableRecord(content: string): { header?: string[]; row: string[] } {
  const [first = "", , row] = content.split("\n");
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, "")
      .split(CELL_SEPARATOR)
      .map((cell) => cell.trim());
  return row === undefined ? { row: cells(first) } : { header: cells(first), row: cells(row) };
}

function Cells({ cells }: { cells: string[] }) {
  return cells.map((cell, i) => (
    // oxlint-disable-next-line react/no-array-index-key -- the cells of one row have no identity beyond their column.
    <div key={i} className="min-w-0 not-last:truncate last:line-clamp-2">
      <renderer.Markdown components={cellComponents}>{cell}</renderer.Markdown>
    </div>
  ));
}

/** The result's product, named from its route; visible on a page row, screen-reader text on the rows under it. */
function ProductLabel({ product, visible }: { product: DocsProduct; visible: boolean }) {
  return (
    <span
      data-search-product={product.id}
      data-highlight-ignore
      className={
        visible ? "shrink-0 rounded-md border border-current px-1.5 text-xs font-normal" : "sr-only"
      }
    >
      <span className="sr-only">, </span>
      {product.label}
    </span>
  );
}

/** fumadocs' search result item with `renderSearchMarkdown` in place of its raw-HTML renderer, table rows as cells, and, under `ProductLabelsContext`, each result labelled with its product. */
export function SearchResultItem({
  table,
  item,
  ...props
}: ComponentProps<typeof SearchDialogListItem>) {
  const { query } = useSearch();
  const highlightRef = useHighlightQuery(query);
  const labels = useContext(ProductLabelsContext);
  const product = labels && item.type !== "action" ? productForUrl(item.url) : undefined;
  const pageRow = item.type === "page";
  const renderMarkdown = useCallback(
    (content: string) =>
      product ? (
        // The paragraph is no longer the prose's first and last child, so it loses that margin reset.
        <div className="flex flex-wrap items-baseline gap-x-2 [&>p]:my-0">
          {renderSearchMarkdown(content)}
          <ProductLabel product={product} visible={pageRow} />
        </div>
      ) : (
        renderSearchMarkdown(content)
      ),
    [product, pageRow],
  );
  if (item.type === "action" || !table || typeof item.content !== "string") {
    return (
      <SearchDialogListItem item={item} table={table} {...props} renderMarkdown={renderMarkdown} />
    );
  }
  const { header, row } = parseTableRecord(item.content);
  return (
    <SearchDialogListItem item={item} table={table} {...props}>
      <div
        ref={highlightRef}
        className={
          header
            ? "contents"
            : "contents *:first:font-medium *:first:text-fd-primary *:nth-2:text-xs *:not-first:text-fd-muted-foreground"
        }
      >
        <Cells cells={row} />
        {product ? <ProductLabel product={product} visible={false} /> : null}
      </div>
    </SearchDialogListItem>
  );
}

interface TableProps {
  table: SearchResultTable;
  Item: (props: {
    item: SearchItemType;
    table?: SearchResultTable;
    onClick: () => void;
  }) => ReactNode;
  onSelect: (item: SearchItemType) => void;
}

/** `SearchDialogList` calls its `Table` renderer as a function, so the hooks live in a component it returns. */
export function renderSearchTable(props: TableProps) {
  return <SearchResultGroup {...props} />;
}

/** A table's rows under its header row, in fumadocs' layout. */
function SearchResultGroup({ table, Item, onSelect }: TableProps) {
  const { query } = useSearch();
  const highlightRef = useHighlightQuery(query);
  const first = table.rows[0];
  const header = first && table.header ? parseTableRecord(first.content).header : undefined;
  const headerId = `fd-search-table-${table.id}`;
  return (
    <div
      role={header ? "group" : undefined}
      aria-labelledby={header ? headerId : undefined}
      className="ms-3 shrink-0 border-s py-2 ps-3.25 pe-2.5"
    >
      <div
        className="grid gap-x-3 overflow-hidden rounded-lg border bg-fd-card text-sm"
        style={{
          gridTemplateColumns: `${"fit-content(30%) ".repeat(table.columns - 1)}minmax(30%, 1fr)`,
        }}
      >
        {header ? (
          <div
            id={headerId}
            ref={highlightRef}
            aria-hidden
            className="col-span-full grid grid-cols-subgrid bg-fd-secondary px-3 py-1 text-xs text-fd-muted-foreground"
          >
            <Cells cells={header} />
          </div>
        ) : null}
        {table.rows.map((row) => (
          <Item key={row.id} item={row} table={table} onClick={() => onSelect(row)} />
        ))}
      </div>
    </div>
  );
}
