"use client";

import {
  Tab as FumadocsTab,
  Tabs as FumadocsTabs,
  TabsList,
  TabsTrigger,
} from "fumadocs-ui/components/tabs";
import { Children, type ComponentProps, type ReactNode, isValidElement } from "react";

// The escaping fumadocs-ui applies to a tab label to get its value.
export function escapeTabValue(value: string): string {
  return value.toLowerCase().replace(/\s/, "-");
}

// The id each panel carries, keyed by its escaped value.
export function panelIds(children: ReactNode): Map<string, string> {
  const ids = new Map<string, string>();
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: unknown; id?: unknown }>(child)) return;
    const { value, id } = child.props;
    if (typeof value === "string" && typeof id === "string") ids.set(escapeTabValue(value), id);
  });
  return ids;
}

// Radix points a tab at the panel id it generates, which a panel's own id replaces.
export function controlsProps(id: string | undefined) {
  return id ? { "aria-controls": id } : {};
}

export const TABS_SCROLL_MARGIN = "scroll-m-28";

// Mounted while inactive so the ids inside stay linkable; the panel class hides it.
export function Tab(props: ComponentProps<typeof FumadocsTab>) {
  return <FumadocsTab forceMount {...props} />;
}

// fumadocs-ui 16.15 `Tabs`, with the trigger list rendered here so each tab
// can name a panel that carries its own id.
export function Tabs({
  items,
  children,
  className,
  ...props
}: ComponentProps<typeof FumadocsTabs> & { items: string[] }) {
  const ids = panelIds(children);
  return (
    <FumadocsTabs
      defaultValue={items[0] === undefined ? undefined : escapeTabValue(items[0])}
      className={className ? `${TABS_SCROLL_MARGIN} ${className}` : TABS_SCROLL_MARGIN}
      {...props}
    >
      <TabsList>
        {items.map((item) => {
          const value = escapeTabValue(item);
          return (
            <TabsTrigger key={value} value={value} {...controlsProps(ids.get(value))}>
              {item}
            </TabsTrigger>
          );
        })}
      </TabsList>
      {children}
    </FumadocsTabs>
  );
}
