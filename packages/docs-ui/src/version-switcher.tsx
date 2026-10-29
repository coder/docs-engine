"use client";

import {
  LINE_ID_PATTERN,
  SUPPORT_STATUSES,
  type SupportStatus,
  TAG_ID_PATTERN,
  compareVersionIdsDesc,
} from "@coder/docs-manifest/version-segment";
import { CaretDown, CaretUpDown, Check, MagnifyingGlass } from "@phosphor-icons/react/ssr";
import { Popover, PopoverContent, PopoverTrigger } from "fumadocs-ui/components/ui/popover";
import { type KeyboardEvent, useId, useState } from "react";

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
  /** Published tags nested under this line, newest first. */
  tags?: VersionSwitcherOption[];
  /** The group the option is listed in; inferred from `channel` and `id` when absent. */
  support?: SupportStatus;
}

const GROUP_LABELS: Record<SupportStatus, string> = {
  development: "Development",
  supported: "Supported",
  unsupported: "Unsupported",
};

function isNumbered(id: string): boolean {
  return LINE_ID_PATTERN.test(id) || TAG_ID_PATTERN.test(id);
}

function supportOf(option: VersionSwitcherOption): SupportStatus {
  if (option.support) return option.support;
  if (option.channel === "development" || !isNumbered(option.id)) return "development";
  return option.channel ? "supported" : "unsupported";
}

function compareOptions(a: VersionSwitcherOption, b: VersionSwitcherOption): number {
  const numbered = Number(isNumbered(a.id)) - Number(isNumbered(b.id));
  if (numbered !== 0 || !isNumbered(a.id)) return numbered;
  return compareVersionIdsDesc(a.id, b.id);
}

interface VersionSwitcherGroup {
  support: SupportStatus;
  options: VersionSwitcherOption[];
}

/** Options split by support status, in display order, newest first; empty groups are left out. */
function groupVersionSwitcherOptions(options: VersionSwitcherOption[]): VersionSwitcherGroup[] {
  return SUPPORT_STATUSES.map((support) => ({
    support,
    options: options.filter((option) => supportOf(option) === support).toSorted(compareOptions),
  })).filter((group) => group.options.length > 0);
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

function matches(option: VersionSwitcherOption, query: string): boolean {
  return option.label.toLowerCase().includes(query) || option.id.toLowerCase().includes(query);
}

export function filterVersionSwitcherOptions(
  options: VersionSwitcherOption[],
  query: string,
): VersionSwitcherOption[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return options;
  const filtered: VersionSwitcherOption[] = [];
  for (const option of options) {
    const tags = (option.tags ?? []).filter((tag) => matches(tag, needle));
    if (tags.length === 0 && !matches(option, needle)) continue;
    const { tags: _all, ...line } = option;
    filtered.push(option.tags ? { ...line, tags } : line);
  }
  return filtered;
}

function currentOf(options: VersionSwitcherOption[]): VersionSwitcherOption | undefined {
  for (const option of options) {
    if (option.current) return option;
    const tag = option.tags?.find((candidate) => candidate.current);
    if (tag) return tag;
  }
  return undefined;
}

function holdsCurrent(option: VersionSwitcherOption): boolean {
  return option.current === true || option.tags?.some((tag) => tag.current) === true;
}

const LIST_MAX_HEIGHT = "min(24rem, var(--radix-popover-content-available-height))";

const ITEM_CLASS =
  "flex items-center gap-2 rounded-lg p-1.5 text-sm hover:bg-fd-accent hover:text-fd-accent-foreground";

function OptionLink({
  option,
  badge,
  className,
  onPick,
}: {
  option: VersionSwitcherOption;
  badge: boolean;
  className?: string;
  onPick: () => void;
}) {
  return (
    <a
      href={option.href}
      onClick={onPick}
      data-version-item=""
      aria-current={option.current ? "true" : undefined}
      className={`${ITEM_CLASS} ${className ?? ""}`.trim()}
    >
      <span className="min-w-0 truncate font-medium">{option.label}</span>
      {badge && option.channel ? <ChannelBadge channel={option.channel} /> : null}
      <Check
        className={`ms-auto size-3.5 shrink-0 text-fd-primary ${option.current ? "" : "invisible"}`.trim()}
      />
    </a>
  );
}

function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-version-item]")];
  if (items.length === 0) return;
  const target = event.target as HTMLElement;
  const at = items.indexOf(target);
  const after = items.findIndex(
    (item) => target.compareDocumentPosition(item) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
  const following = after === -1 ? items.length : after;
  let next: number;
  if (event.key === "ArrowDown") next = Math.min(at === -1 ? following : at + 1, items.length - 1);
  else if (event.key === "ArrowUp") next = Math.max(at === -1 ? following - 1 : at - 1, 0);
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else return;
  if (event.target instanceof HTMLInputElement && (event.key === "Home" || event.key === "End")) {
    return;
  }
  event.preventDefault();
  items[next]?.focus();
}

/**
 * The docs version switcher: an animated popover dropdown that mirrors the
 * Fumadocs sidebar tabs dropdown (`SidebarTabsDropdown`) - the same trigger,
 * overlay, and option styling - with a channel badge where that component puts
 * icons and descriptions, and a line's `tags` in a collapsible section. The host resolves each option's `href` and marks the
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
  const [query, setQuery] = useState("");
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [unsupportedToggled, setUnsupportedToggled] = useState<boolean>();
  const baseId = useId();
  const current = currentOf(options) ?? options[0];
  if (!current) return null;
  const searchable = options.some((option) => option.tags?.length);
  const searching = query.trim() !== "";
  const visible = filterVersionSwitcherOptions(options, query);
  const groups = groupVersionSwitcherOptions(visible);
  const close = () => setOpen(false);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const onQuery = (value: string) => setQuery(value);
  const isExpanded = (option: VersionSwitcherOption) =>
    query.trim() !== "" && option.tags?.length
      ? true
      : (toggled.get(option.id) ?? holdsCurrent(option));
  const toggle = (option: VersionSwitcherOption) =>
    setToggled((previous) => new Map(previous).set(option.id, !isExpanded(option)));
  const isGroupOpen = (group: VersionSwitcherGroup) =>
    group.support !== "unsupported" ||
    searching ||
    (unsupportedToggled ?? group.options.some(holdsCurrent));

  const renderOption = (option: VersionSwitcherOption) => {
    if (!option.tags?.length) {
      return <OptionLink key={option.id} option={option} badge onPick={close} />;
    }
    const isOpen = isExpanded(option);
    const tagsId = `${baseId}-${option.id}`;
    return (
      <div key={option.id} className="flex flex-col gap-1">
        <div className="flex items-center gap-0.5">
          <OptionLink option={option} badge className="min-w-0 flex-1" onPick={close} />
          <button
            type="button"
            aria-label={`${option.label} tags`}
            aria-expanded={isOpen}
            aria-controls={tagsId}
            onClick={() => toggle(option)}
            className="shrink-0 rounded-lg p-1.5 text-fd-muted-foreground hover:bg-fd-accent hover:text-fd-accent-foreground"
          >
            <CaretDown
              className={`size-3.5 transition-transform ${isOpen ? "" : "-rotate-90 rtl:rotate-90"}`.trim()}
            />
          </button>
        </div>
        <div
          id={tagsId}
          hidden={!isOpen}
          className="relative flex flex-col gap-1 before:absolute before:inset-y-1 before:inset-s-2.5 before:w-px before:bg-fd-border before:content-['']"
        >
          {isOpen
            ? option.tags.map((tag) => (
                <OptionLink
                  key={tag.id}
                  option={tag}
                  badge={false}
                  className="ps-5"
                  onPick={close}
                />
              ))
            : null}
        </div>
      </div>
    );
  };

  const renderGroup = (group: VersionSwitcherGroup) => {
    const headingId = `${baseId}-${group.support}-heading`;
    const listId = `${baseId}-${group.support}-list`;
    const isOpen = isGroupOpen(group);
    const count = group.options.length;
    const noun = count === 1 ? "version" : "versions";
    return (
      <div
        key={group.support}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset implies form controls; this groups links.
        role="group"
        aria-labelledby={headingId}
        className="flex flex-col gap-1"
      >
        <div id={headingId} className="px-1.5 pt-1.5 text-xs font-medium text-fd-muted-foreground">
          {GROUP_LABELS[group.support]}
        </div>
        {group.support === "unsupported" && !searching ? (
          <button
            type="button"
            data-version-item=""
            data-version-group-toggle=""
            aria-expanded={isOpen}
            aria-controls={listId}
            onClick={() => setUnsupportedToggled(!isOpen)}
            className={`${ITEM_CLASS} text-fd-muted-foreground`}
          >
            <CaretDown
              className={`size-3.5 shrink-0 transition-transform ${isOpen ? "" : "-rotate-90 rtl:rotate-90"}`.trim()}
            />
            {`${isOpen ? "Hide" : "Show"} ${count} unsupported ${noun}`}
          </button>
        ) : null}
        <div id={listId} hidden={!isOpen} className="flex flex-col gap-1">
          {isOpen ? group.options.map(renderOption) : null}
        </div>
      </div>
    );
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        className={`flex w-full items-center gap-2 rounded-lg border bg-fd-secondary/50 p-2 text-start text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent data-[state=open]:bg-fd-accent data-[state=open]:text-fd-accent-foreground ${className ?? ""}`.trim()}
      >
        <span className="flex min-w-0 items-center">
          <span className="truncate">{current.label}</span>
          {current.channel ? <ChannelBadge channel={current.channel} /> : null}
        </span>
        <CaretUpDown className="ms-auto size-4 shrink-0 text-fd-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent
        aria-label="Versions"
        onKeyDown={moveFocus}
        style={{ maxHeight: LIST_MAX_HEIGHT }}
        className="flex w-(--radix-popover-trigger-width) flex-col gap-1 overflow-hidden p-1"
      >
        {searchable ? (
          <label className="mb-1 flex shrink-0 items-center gap-2 rounded-lg border bg-fd-secondary/50 px-2 py-1.5 text-fd-muted-foreground focus-within:border-fd-ring">
            <MagnifyingGlass className="size-4 shrink-0" aria-hidden />
            <input
              type="search"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                const first = event.currentTarget
                  .closest("[data-radix-popper-content-wrapper]")
                  ?.querySelector<HTMLAnchorElement>("a[data-version-item]");
                if (!first) return;
                event.preventDefault();
                first.click();
              }}
              data-version-item=""
              aria-label="Search versions"
              placeholder="Search versions"
              autoComplete="off"
              spellCheck={false}
              className="w-full min-w-0 bg-transparent text-sm text-fd-foreground placeholder:text-fd-muted-foreground focus-visible:outline-none"
            />
          </label>
        ) : null}
        <div
          data-version-list=""
          className="-mx-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1 fd-scroll-container"
        >
          {visible.length === 0 ? (
            <output className="p-1.5 text-sm text-fd-muted-foreground">No matching versions</output>
          ) : null}
          {groups.map(renderGroup)}
        </div>
      </PopoverContent>
    </Popover>
  );
}
