"use client";

import { type TableHTMLAttributes, useEffect, useId, useRef, useState } from "react";

const WRAPPER = "[data-scroll-table]";
const HEADINGS = "h2, h3, h4, h5, h6";

type RegionName = { "aria-labelledby": string } | { "aria-label": string };

const captionOf = (wrapper: Element) => wrapper.querySelector(":scope > table > caption");

// The heading's own text, without the screen-reader label of any button inside it.
function headingText(heading: Element): string {
  const copy = heading.cloneNode(true) as Element;
  for (const button of copy.querySelectorAll("button")) button.remove();
  return copy.textContent?.trim() ?? "";
}

const tableName = (text: string) => (/\btable$/i.test(text) ? text : `${text} table`);

const names = new WeakMap<Element, string>();

// Landmark names must be unique on the page, so one document-order pass names every wrapper.
function nameWrappers(doc: Document) {
  const texts = new Map<Element, string>();
  const textOf = (heading: Element) => {
    if (!texts.has(heading)) texts.set(heading, headingText(heading));
    return texts.get(heading) ?? "";
  };
  const level = (heading: Element) => Number(heading.tagName.slice(1));
  const open: Element[] = [];
  const found: { wrapper: Element; plain: string; qualified: string }[] = [];
  const captions: string[] = [];
  let index = 0;
  for (const node of doc.querySelectorAll(`${HEADINGS}, ${WRAPPER}`)) {
    if (!node.matches(WRAPPER)) {
      const closed = open.findIndex((heading) => level(heading) >= level(node));
      if (closed >= 0) open.length = closed;
      open.push(node);
      continue;
    }
    index++;
    const caption = captionOf(node);
    if (caption) {
      captions.push(caption.textContent?.replace(/\s+/g, " ").trim() ?? "");
      continue;
    }
    const scope = node.closest("article") ?? doc;
    const [heading, parent] = open.filter((h) => scope.contains(h)).reverse();
    const text = heading ? textOf(heading) : "";
    const plain = text ? tableName(text) : `Table ${index}`;
    const parentText = text && parent ? textOf(parent) : "";
    const qualified = parentText ? `${plain} in ${parentText}` : plain;
    found.push({ wrapper: node, plain, qualified });
  }
  const plainCount = new Map<string, number>();
  for (const { plain } of found) plainCount.set(plain, (plainCount.get(plain) ?? 0) + 1);
  // A wrapper keeps the name it already has; a newcomer takes the next one not in use,
  // including names that captioned tables take from their captions.
  const used = new Set<string>(captions);
  for (const { wrapper } of found) {
    const name = names.get(wrapper);
    if (name) used.add(name);
  }
  const next = new Map<string, number>();
  for (const { wrapper, plain, qualified } of found) {
    if (names.has(wrapper)) continue;
    const base = (plainCount.get(plain) ?? 0) > 1 ? qualified : plain;
    let nth = next.get(base) ?? 1;
    while (used.has(nth > 1 ? `${base} (${nth})` : base)) nth++;
    const name = nth > 1 ? `${base} (${nth})` : base;
    next.set(base, nth + 1);
    used.add(name);
    names.set(wrapper, name);
  }
}

function regionName(wrapper: HTMLElement, captionId: string): RegionName {
  const caption = captionOf(wrapper);
  if (caption) {
    caption.id ||= captionId;
    return { "aria-labelledby": caption.id };
  }
  if (!names.has(wrapper)) nameWrappers(wrapper.ownerDocument);
  return { "aria-label": names.get(wrapper) ?? "Table" };
}

// Unlike fumadocs-ui 16.19.0's `Table` (src/mdx.tsx), a named tab stop only when it overflows.
export function ScrollTable(props: TableHTMLAttributes<HTMLTableElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const [name, setName] = useState<RegionName | null>(null);
  useEffect(() => {
    const wrapper = ref.current;
    if (!wrapper) return;
    let named: RegionName | undefined;
    // The name is reused, so a resize that keeps the overflow state renders nothing new.
    const measure = () =>
      setName(
        wrapper.scrollWidth > wrapper.clientWidth
          ? (named ??= regionName(wrapper, captionId))
          : null,
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(wrapper);
    if (wrapper.firstElementChild) observer.observe(wrapper.firstElementChild);
    return () => observer.disconnect();
  }, [captionId]);
  const region = name ? { tabIndex: 0, role: "region", ...name } : {};
  return (
    <div
      ref={ref}
      className="relative overflow-auto prose-no-margin my-6"
      data-scroll-table=""
      {...region}
    >
      <table {...props} />
    </div>
  );
}
