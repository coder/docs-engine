"use client";

import { type TableHTMLAttributes, useEffect, useId, useRef, useState } from "react";

const WRAPPER = "[data-scroll-table]";
const HEADINGS = "h2, h3, h4, h5, h6";

type RegionName = { "aria-labelledby": string } | { "aria-label": string };

const precedes = (a: Node, b: Node) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

const scopeOf = (wrapper: Element): ParentNode =>
  wrapper.closest("article") ?? wrapper.ownerDocument;

function headingBefore(wrapper: Element): Element | undefined {
  return [...scopeOf(wrapper).querySelectorAll(HEADINGS)]
    .filter((heading) => precedes(heading, wrapper))
    .at(-1);
}

// The heading's own text, without its copy-link button's screen-reader label.
function headingText(heading: Element): string {
  const copy = heading.cloneNode(true) as Element;
  for (const button of copy.querySelectorAll("button")) button.remove();
  return copy.textContent?.trim() ?? "";
}

// Landmark names must be unique on the page, so names repeat-count across every wrapper.
function regionName(wrapper: HTMLElement, captionId: string): RegionName {
  const caption = wrapper.querySelector(":scope > table > caption");
  if (caption) {
    caption.id ||= captionId;
    return { "aria-labelledby": caption.id };
  }
  const wrappers = [...wrapper.ownerDocument.querySelectorAll(WRAPPER)];
  const heading = headingBefore(wrapper);
  if (!heading) return { "aria-label": `Table ${wrappers.indexOf(wrapper) + 1}` };
  const text = headingText(heading);
  const base = /\btable$/i.test(text) ? text : `${text} table`;
  const nth = wrappers
    .slice(0, wrappers.indexOf(wrapper) + 1)
    .filter((other) => headingBefore(other) === heading).length;
  return { "aria-label": nth > 1 ? `${base} (${nth})` : base };
}

// fumadocs-ui 16.15.14 `Table` (src/mdx.tsx), made keyboard-scrollable when it overflows.
export function ScrollTable(props: TableHTMLAttributes<HTMLTableElement>) {
  const ref = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const [name, setName] = useState<RegionName | null>(null);
  useEffect(() => {
    const wrapper = ref.current;
    if (!wrapper) return;
    const measure = () =>
      setName(wrapper.scrollWidth > wrapper.clientWidth ? regionName(wrapper, captionId) : null);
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
