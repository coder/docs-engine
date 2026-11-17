"use client";

import { TabsContent, TabsList, TabsTrigger } from "fumadocs-ui/components/tabs";
// The unstyled container takes a controlled `value`, which the clamp below needs.
import { Tabs as TabsRoot } from "fumadocs-ui/components/tabs.unstyled";
import { Children, type ReactNode, isValidElement, useId, useState } from "react";

// The escaping fumadocs-ui applies to a tab label to get its value.
export function escapeTabValue(value: string): string {
  return value.toLowerCase().replace(/\s/, "-");
}

// Container styling of fumadocs-ui 16.17.9's styled `Tabs`, plus the offset headings scroll with.
export const TABS_CLASSNAME =
  "flex flex-col overflow-hidden rounded-xl border bg-fd-secondary my-4 scroll-m-28";

export interface TabProps {
  value: string;
  id?: string;
  children?: ReactNode;
}

// One panel's content; the enclosing tab set renders it.
export function Tab({ children }: TabProps) {
  return <>{children}</>;
}

function panelsOf(children: ReactNode): Map<string, TabProps> {
  const panels = new Map<string, TabProps>();
  Children.forEach(children, (child) => {
    if (isValidElement<TabProps>(child) && typeof child.props.value === "string") {
      panels.set(escapeTabValue(child.props.value), child.props);
    }
  });
  return panels;
}

const idSafe = (text: string) => text.replace(/[^\w-]+/g, "-");

export interface TabSetProps {
  items: string[];
  children: ReactNode;
  value: string | undefined;
  onValueChange: (value: string) => void;
  groupId?: string;
  persist?: boolean;
}

// Panels stay mounted so ids inside inactive tabs resolve; ids avoid Radix's label-derived ones.
export function TabSet({ items, children, value, onValueChange, groupId, persist }: TabSetProps) {
  const baseId = idSafe(useId());
  const values = items.map(escapeTabValue);
  const panels = panelsOf(children);
  const ids = (v: string) => ({
    tab: `${baseId}tab-${idSafe(v)}`,
    panel: panels.get(v)?.id ?? `${baseId}panel-${idSafe(v)}`,
  });
  return (
    <TabsRoot
      className={TABS_CLASSNAME}
      groupId={groupId}
      persist={persist}
      value={value}
      onValueChange={(next) => {
        if (values.includes(next)) onValueChange(next);
      }}
    >
      <TabsList>
        {items.map((item, index) => {
          const v = values[index] as string;
          return (
            <TabsTrigger key={v} value={v} id={ids(v).tab} aria-controls={ids(v).panel}>
              {item}
            </TabsTrigger>
          );
        })}
      </TabsList>
      {values.map((v) => {
        const panel = panels.get(v);
        if (!panel) return null;
        return (
          <TabsContent
            key={v}
            value={v}
            id={ids(v).panel}
            aria-labelledby={ids(v).tab}
            forceMount
            hidden={v !== value}
          >
            {panel.children}
          </TabsContent>
        );
      })}
    </TabsRoot>
  );
}

// The tab set the tabs transform emits for labels that aren't operating systems.
export function Tabs({
  items,
  children,
  groupId,
  persist,
}: {
  items: string[];
  children: ReactNode;
  groupId?: string;
  persist?: boolean;
}) {
  const [value, setValue] = useState(() => (items[0] ? escapeTabValue(items[0]) : undefined));
  return (
    <TabSet
      items={items}
      value={value}
      onValueChange={setValue}
      groupId={groupId}
      persist={persist}
    >
      {children}
    </TabSet>
  );
}
