// Replace the Releases page's `<div data-releases-table>…fallback…</div>`
// marker with `<ReleasesTable schedule="…" refreshUrl="…">` holding the
// build-time schedule, with a plain Markdown table of the same rows as its
// children so the search index and the Markdown twin carry the data too.
// Older refs' static calendar reaches here already rewritten into the marker
// (see ../legacy-release-calendar.ts). Without a schedule the plugin does
// nothing and the fallback renders as is.

import {
  RELEASE_SCHEDULE_COLUMNS,
  type ReleaseSchedule,
  releaseScheduleAsOf,
  releaseScheduleDisplayRows,
} from "@coder/docs-config";
import { divDelta, splitAtClosingDiv } from "./html-delimiters.js";
import { isHtml, type MdastNode } from "./mdast.js";

export const RELEASES_TABLE_OPEN = /^\s*<div\s+data-releases-table(?:\s*=\s*"")?\s*>/i;

export interface ReleasesTableOptions {
  /** The schedule fetched at build time; without one the page is left as authored. */
  schedule?: ReleaseSchedule | null;
  /** Where the page refreshes the schedule from; omitted where there is no router. */
  refreshUrl?: string;
}

function text(value: string): MdastNode {
  return { type: "text", value };
}

function cell(children: MdastNode[]): MdastNode {
  return { type: "tableCell", children };
}

function linked(label: string, href: string | null): MdastNode[] {
  return href ? [{ type: "link", url: href, children: [text(label)] }] : [text(label)];
}

function tableOf(schedule: ReleaseSchedule): MdastNode {
  const header: MdastNode = {
    type: "tableRow",
    children: RELEASE_SCHEDULE_COLUMNS.map((column) => ({
      ...cell([text(column)]),
      data: { hProperties: { scope: "col" } },
    })),
  };
  const rows = releaseScheduleDisplayRows(schedule).map((row): MdastNode => ({
    type: "tableRow",
    children: [
      cell(linked(row.minor, row.releaseHref)),
      cell(row.releaseDate ? [text(row.releaseDate)] : []),
      cell([text(row.status)]),
      cell(row.latestTag ? linked(row.latestTag, row.latestHref) : [text("N/A")]),
    ],
  }));
  return {
    type: "table",
    align: RELEASE_SCHEDULE_COLUMNS.map(() => null),
    children: [header, ...rows],
  };
}

function releasesTable(schedule: ReleaseSchedule, refreshUrl: string): MdastNode {
  const attributes = [
    { type: "mdxJsxAttribute", name: "schedule", value: JSON.stringify(schedule) },
  ];
  if (refreshUrl)
    attributes.push({ type: "mdxJsxAttribute", name: "refreshUrl", value: refreshUrl });
  return {
    type: "mdxJsxFlowElement",
    name: "ReleasesTable",
    attributes,
    children: [
      tableOf(schedule),
      { type: "paragraph", children: [text(releaseScheduleAsOf(schedule))] },
    ],
  };
}

// The index of the node that closes the marker opened at `openIndex`, or null
// when the block is not cleanly closed by a lone `</div>`. An unclosed or
// malformed block is left alone: its fallback renders, which is the safe miss.
function markerEnd(children: MdastNode[], openIndex: number): number | null {
  const open = children[openIndex];
  if (!isHtml(open)) return null;
  const residual = open.value.replace(RELEASES_TABLE_OPEN, "");
  if (residual.trim() !== "") return null;
  let depth = 1;
  for (let j = openIndex + 1; j < children.length; j++) {
    const node = children[j];
    if (!isHtml(node)) continue;
    const split = splitAtClosingDiv(node.value, depth);
    if (split.closed) return split.before.trim() === "" && split.after.trim() === "" ? j : null;
    depth += divDelta(node.value);
    if (!Number.isFinite(depth)) return null;
  }
  return null;
}

function transformList(
  nodes: MdastNode[],
  schedule: ReleaseSchedule,
  refreshUrl: string,
): MdastNode[] {
  const out: MdastNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i] as MdastNode;
    if (isHtml(node)) {
      const end = RELEASES_TABLE_OPEN.test(node.value) ? markerEnd(nodes, i) : null;
      if (end !== null) {
        out.push(releasesTable(schedule, refreshUrl));
        i = end;
        continue;
      }
    }
    if (node.children) node.children = transformList(node.children, schedule, refreshUrl);
    out.push(node);
  }
  return out;
}

export function remarkReleasesTable(options: ReleasesTableOptions = {}) {
  return (tree: MdastNode): void => {
    const { schedule, refreshUrl = "" } = options;
    if (!schedule || !tree.children) return;
    tree.children = transformList(tree.children, schedule, refreshUrl);
  };
}
