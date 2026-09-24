"use client";

import { usePathname } from "fumadocs-core/framework";
import Link from "fumadocs-core/link";
import type * as PageTree from "fumadocs-core/page-tree";
import {
  SidebarFolderContent as FolderContentRoot,
  SidebarFolder as FolderRoot,
  SidebarFolderTrigger as FolderTriggerRoot,
  useAutoScroll,
  useFolder,
  useSidebar,
} from "fumadocs-ui/components/sidebar/base";
import { CollapsibleTrigger } from "fumadocs-ui/components/ui/collapsible";
import { useTreePath } from "fumadocs-ui/contexts/tree";
import { type ReactNode, useRef } from "react";

// Adapted from fumadocs-ui 16.15.11 dist/layouts/docs/slots/sidebar.js (SidebarFolder*).
const itemClass =
  "relative flex flex-row items-center gap-2 p-2 text-start text-fd-muted-foreground wrap-anywhere [&_svg]:size-4 [&_svg]:shrink-0";
const highlightClass =
  "data-[active=true]:before:content-[''] data-[active=true]:before:bg-fd-primary data-[active=true]:before:absolute data-[active=true]:before:w-px data-[active=true]:before:inset-y-2.5 data-[active=true]:before:inset-s-2.5";

const itemOffset = (depth: number) => `calc(${2 + 3 * depth} * var(--spacing))`;

function isActive(href: string, pathname: string) {
  const normalize = (url: string) => (url.length > 1 && url.endsWith("/") ? url.slice(0, -1) : url);
  return normalize(href) === normalize(pathname);
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`transition-transform ${open ? "" : "-rotate-90 rtl:rotate-90"}`}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function SplitRow({ item }: { item: PageTree.Folder & { index: PageTree.Item } }) {
  const ref = useRef<HTMLAnchorElement>(null);
  const folder = useFolder();
  const { open, depth, collapsible } = folder ?? { open: false, depth: 1, collapsible: true };
  const { prefetch } = useSidebar();
  const active = isActive(item.index.url, usePathname());
  useAutoScroll(active, ref);
  return (
    <div data-folder-row="" className="flex flex-row items-stretch rounded-lg">
      <Link
        ref={ref}
        href={item.index.url}
        external={item.index.external}
        prefetch={prefetch}
        data-active={active}
        data-folder-link=""
        // The page may already be open, so navigating alone would not reopen a collapsed section.
        onClick={() => folder?.setOpen(true)}
        className={`${itemClass} ${depth > 1 ? highlightClass : ""} min-w-0 flex-1 ${collapsible ? "rounded-s-lg" : "rounded-lg"} data-[active=true]:bg-fd-primary/10 data-[active=true]:text-fd-primary`}
        style={{ paddingInlineStart: itemOffset(depth - 1) }}
      >
        {item.icon}
        {item.name}
      </Link>
      {collapsible ? (
        <CollapsibleTrigger
          data-folder-toggle=""
          className="relative flex w-8 shrink-0 items-center justify-center text-fd-muted-foreground [&_svg]:size-4"
        >
          <span
            data-folder-chevron=""
            className="flex size-6 items-center justify-center rounded-md"
          >
            <Chevron open={open} />
          </span>
          <span className="sr-only">
            {open ? "Collapse" : "Expand"} {item.name}
          </span>
        </CollapsibleTrigger>
      ) : null}
    </div>
  );
}

function PagelessRow({ item }: { item: PageTree.Folder }) {
  const { depth } = useFolder() ?? { depth: 1 };
  return (
    <FolderTriggerRoot
      data-folder-trigger=""
      className={`${itemClass} w-full rounded-lg`}
      style={{ paddingInlineStart: itemOffset(depth - 1) }}
    >
      {item.icon}
      {item.name}
    </FolderTriggerRoot>
  );
}

function FolderContent({ children }: { children: ReactNode }) {
  const { depth } = useFolder() ?? { depth: 1 };
  return (
    <FolderContentRoot
      className={`relative ${depth === 1 ? "before:absolute before:inset-y-1 before:inset-s-2.5 before:w-px before:bg-fd-border before:content-['']" : ""}`}
    >
      <div className="flex flex-col gap-0.5 pt-0.5">{children}</div>
    </FolderContentRoot>
  );
}

/** A folder with a page is a split row: the name links, the chevron only toggles. */
export function SidebarFolder({ item, children }: { item: PageTree.Folder; children: ReactNode }) {
  const path = useTreePath();
  const index = item.index;
  return (
    <FolderRoot
      collapsible={item.collapsible}
      active={path.includes(item)}
      defaultOpen={item.defaultOpen}
    >
      {index ? <SplitRow item={{ ...item, index }} /> : <PagelessRow item={item} />}
      <FolderContent>{children}</FolderContent>
    </FolderRoot>
  );
}
