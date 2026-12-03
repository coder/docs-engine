"use client";

import Link from "fumadocs-core/link";
import { Popover, PopoverContent, PopoverTrigger } from "fumadocs-ui/components/ui/popover";
import { useTreeContext } from "fumadocs-ui/contexts/tree";
import { Check, ChevronsUpDown } from "lucide-react";
import { type KeyboardEvent, useState } from "react";
import { type DocsProduct, productForUrl, trackDocsEvent } from "@coder/docs-config/client";
import { productHome, productRoots, treeHome } from "./product-roots.js";

interface Choice {
  id: string;
  title: string;
  description?: string;
  href: string;
  current: boolean;
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-product-item]")];
  const at = items.indexOf(event.target as HTMLElement);
  let next: number;
  if (event.key === "ArrowDown") next = Math.min(at + 1, items.length - 1);
  else if (event.key === "ArrowUp") next = Math.max(at - 1, 0);
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else return;
  event.preventDefault();
  items[next]?.focus();
}

/**
 * The product switcher in the sidebar: Coder, and each product the page tree
 * holds as a root folder (`productRootsPlugin`). It reads the page the reader
 * is on from Fumadocs' tree context, whose `root` is the root folder the page
 * sits in, so it follows client-side navigation without a prop. It renders
 * nothing when the tree has no product root, which is every version but the
 * latest.
 *
 * It mirrors Fumadocs' `SidebarTabsDropdown`, whose list has no accessible
 * name and does not mark the current option with `aria-current`.
 */
export function ProductSwitcher({ primary }: { primary: DocsProduct }) {
  const { root, full } = useTreeContext();
  const [open, setOpen] = useState(false);
  const roots = productRoots(full);
  const coderHome = treeHome(full);
  if (roots.length === 0 || coderHome === undefined) return null;

  const choices: Choice[] = [
    {
      id: "coder",
      title: primary.label,
      description: primary.description,
      href: coderHome,
      current: root === full,
    },
  ];
  for (const folder of roots) {
    const href = productHome(folder);
    if (href === undefined || typeof folder.name !== "string") continue;
    choices.push({
      id: folder.$id ?? folder.name,
      title: folder.name,
      description: typeof folder.description === "string" ? folder.description : undefined,
      href,
      current: root === folder,
    });
  }
  const current = choices.find((choice) => choice.current) ?? choices[0];
  if (!current) return null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-product-switcher=""
        aria-label={`Product: ${current.title}`}
        className="flex w-full items-center gap-2 rounded-lg border bg-fd-secondary/50 p-2 text-start text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent data-[state=open]:bg-fd-accent data-[state=open]:text-fd-accent-foreground"
      >
        <span className="truncate">{current.title}</span>
        <ChevronsUpDown aria-hidden className="ms-auto size-4 shrink-0 text-fd-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        aria-label="Products"
        onKeyDown={moveFocus}
        className="flex w-(--radix-popover-trigger-width) flex-col gap-1 p-1"
      >
        {choices.map((choice) => (
          <Link
            key={choice.id}
            href={choice.href}
            data-product-item=""
            aria-current={choice.current ? "true" : undefined}
            onClick={() => {
              setOpen(false);
              if (choice === current) return;
              trackDocsEvent("docs_product_switch", {
                from_product: productForUrl(current.href).id,
                to_product: productForUrl(choice.href).id,
              });
            }}
            className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{choice.title}</span>
              {choice.description ? (
                <span className="mt-0.5 block text-[0.8125rem] text-fd-muted-foreground">
                  {choice.description}
                </span>
              ) : null}
            </span>
            <Check
              aria-hidden
              className={`ms-auto size-3.5 shrink-0 text-fd-primary ${choice.current ? "" : "invisible"}`.trim()}
            />
          </Link>
        ))}
      </PopoverContent>
    </Popover>
  );
}
