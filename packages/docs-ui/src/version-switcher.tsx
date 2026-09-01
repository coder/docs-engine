"use client";

import { CaretUpDown, Check } from "@phosphor-icons/react/ssr";
import { Popover, PopoverContent, PopoverTrigger } from "fumadocs-ui/components/ui/popover";
import { useState } from "react";

/**
 * One entry in the version switcher: a version `id`, its display `label`, the
 * `href` to navigate to when picked (already resolved by the host to the
 * equivalent page or the version home), an optional support-line `channel`
 * badge, and whether it is the version currently being viewed.
 */
export interface VersionSwitcherOption {
  id: string;
  label: string;
  href: string;
  channel?: string;
  current?: boolean;
}

// Display text for the known support-line channels. An unknown channel falls
// back to its raw key so the badge still renders.
const CHANNEL_LABELS: Record<string, string> = {
  mainline: "Mainline",
  stable: "Stable",
  security: "Security",
  esr: "ESR",
  development: "Development",
};

function ChannelBadge({ channel }: { channel: string }) {
  return (
    <span className="ml-2 shrink-0 rounded-full border border-fd-border px-1.5 py-0.5 text-[10px] font-medium uppercase leading-none tracking-wide text-fd-muted-foreground">
      {CHANNEL_LABELS[channel] ?? channel}
    </span>
  );
}

/**
 * The docs version switcher: an animated popover dropdown that mirrors the
 * Fumadocs sidebar tabs dropdown (`SidebarTabsDropdown`) - the same trigger,
 * overlay, and option styling - with a channel badge where that component puts
 * icons and descriptions. The host resolves each option's `href` and marks the
 * `current` one; options are plain anchors, so it never imports `next/*` and
 * renders the same in a static export and a server app.
 */
export function VersionSwitcher({
  options,
  className,
}: {
  options: VersionSwitcherOption[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.current) ?? options[0];
  if (!current) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={`flex w-full items-center gap-2 rounded-lg border bg-fd-secondary/50 p-2 text-start text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent data-[state=open]:bg-fd-accent data-[state=open]:text-fd-accent-foreground ${className ?? ""}`.trim()}
      >
        <span className="flex min-w-0 items-center">
          <span className="truncate">{current.label}</span>
          {current.channel ? <ChannelBadge channel={current.channel} /> : null}
        </span>
        <CaretUpDown className="ms-auto size-4 shrink-0 text-fd-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent className="flex w-(--radix-popover-trigger-width) flex-col gap-1 p-1 fd-scroll-container">
        {options.map((option) => (
          <a
            key={option.id}
            href={option.href}
            onClick={() => setOpen(false)}
            aria-current={option.current ? "true" : undefined}
            className="flex items-center gap-2 rounded-lg p-1.5 text-sm hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <span className="min-w-0 truncate font-medium">{option.label}</span>
            {option.channel ? <ChannelBadge channel={option.channel} /> : null}
            <Check
              className={`ms-auto size-3.5 shrink-0 text-fd-primary ${option.current ? "" : "invisible"}`.trim()}
            />
          </a>
        ))}
      </PopoverContent>
    </Popover>
  );
}
