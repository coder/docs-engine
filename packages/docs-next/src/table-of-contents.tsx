"use client";

import type { TOCItemType } from "fumadocs-core/toc";
import { TOCScrollArea, useTOCItems } from "fumadocs-ui/components/toc";
import { TOCEmpty } from "fumadocs-ui/components/toc/default";
import type { TOCProps } from "fumadocs-ui/layouts/docs/page/slots/toc";
import { type ReactElement, useCallback, useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "./display-preferences.js";
import { TOC_NAV_LABEL } from "./toc.js";

/**
 * The desktop "On this page" list, drawn like Fumadocs' own but with one entry
 * highlighted: the heading a click on the list would jump to.
 *
 * Fumadocs' list marks every heading in the viewport at once, so the animated
 * indicator stretches across two or three entries and never says which heading
 * the reader is at; its `single` option keeps only the first fully visible
 * heading, which is the one at the bottom of the screen as often as the one
 * being read, and it drops a heading it once suppressed, so the highlight can
 * skip two entries ahead. Neither is where a reader is. Here the current
 * heading is the last one whose landing position (its top, less its scroll
 * margin, clamped to the bottom of the page) is at or above the scroll offset:
 * exactly the entry whose click would leave the page where it is. Nothing is
 * highlighted until the first heading has been reached, and at the bottom of
 * the page the last heading is current even when the page is too short to
 * scroll it to the top.
 *
 * The rendering (the faint depth-following line beside every entry, the
 * primary-colored indicator clipped to the current entry and sliding along
 * that line, the step numbers) is ported from fumadocs-ui's
 * `components/toc/default.tsx` and `layouts/docs/page/slots/toc.tsx`, minus the
 * dot at the indicator's end, which moved to the entry's top or bottom with the
 * scroll direction. The container's classes come from the same slot file and
 * bind this list to the docs layout's grid, so compare them against that file
 * when fumadocs-ui is upgraded. Entries are never hidden with CSS to trim the
 * list: the indicator is one path through every rendered entry's measured
 * box, and a `display: none` entry measures as a zero-height box at the top of
 * the list and bends the path into a second line.
 *
 * The mobile popover stays Fumadocs' own, with `single` so it too marks one
 * entry (refer to `tableOfContent` in `./toc-options.ts`).
 */

/** A heading's id and the scroll offset a click on its entry lands the page at. */
export interface HeadingTarget {
  id: string;
  target: number;
}

/**
 * The scroll offset a jump to a heading lands on: the heading's top less its
 * scroll margin (the sticky header's height, which the docs headings carry as
 * `scroll-margin-top`), and no further than the page can scroll.
 */
export function landingOffset(top: number, scrollMargin: number, maxScroll: number): number {
  return Math.min(Math.max(top - scrollMargin, 0), maxScroll);
}

/**
 * The heading a click would jump to from `scrollTop`: the last one, in list
 * order, whose landing offset is at or above the current offset. Undefined
 * above the first heading. The one-pixel tolerance absorbs the sub-pixel
 * difference between a heading's measured top and the offset the browser
 * actually lands on.
 *
 * Headings in the last window-height of the page all land at the bottom, so at
 * the bottom they tie. `preferred` is the heading the URL fragment names: when
 * it is one of the tied headings (the reader just clicked it, or arrived by
 * its link), it wins the tie, so a click always highlights its own entry.
 * Otherwise the last of them is current: the reader has reached the end.
 */
export function currentHeading(
  targets: HeadingTarget[],
  scrollTop: number,
  preferred?: string,
): string | undefined {
  let current: string | undefined;
  let preferredLandsHere = false;
  for (const { id, target } of targets) {
    if (target > scrollTop + 1) continue;
    current = id;
    if (id === preferred && target >= scrollTop - 1) preferredLandsHere = true;
  }
  return preferredLandsHere ? preferred : current;
}

/** The ids the list can highlight: same-page anchors, in list order. */
function headingIds(items: TOCItemType[]): string[] {
  return items.flatMap((item) => (item.url.startsWith("#") ? [item.url.slice(1)] : []));
}

/** The heading id the URL fragment names, if any. */
function fragment(): string | undefined {
  const hash = window.location.hash.slice(1);
  if (!hash) return undefined;
  try {
    return decodeURIComponent(hash);
  } catch {
    return hash;
  }
}

/**
 * Follows the window's scroll position and reports the current heading's id.
 * Recomputed on scroll and resize and whenever the document changes height
 * (images loading, accordions opening), at most once per animation frame.
 */
function useCurrentHeading(items: TOCItemType[]): string | undefined {
  const [current, setCurrent] = useState<string | undefined>(undefined);

  useEffect(() => {
    const ids = headingIds(items);
    let frame = 0;

    const update = () => {
      frame = 0;
      const scrollTop = window.scrollY;
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      const targets: HeadingTarget[] = [];
      for (const id of ids) {
        const element = document.getElementById(id);
        if (!element) continue;
        const top = element.getBoundingClientRect().top + scrollTop;
        const margin = Number.parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
        targets.push({ id, target: landingOffset(top, margin, maxScroll) });
      }
      setCurrent(currentHeading(targets, scrollTop, fragment()));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };

    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // A click on an entry at the bottom of the page changes the fragment
    // without scrolling anything.
    window.addEventListener("hashchange", schedule);
    const resize = new ResizeObserver(schedule);
    resize.observe(document.body);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
      resize.disconnect();
    };
  }, [items]);

  return current;
}

function cx(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

// Horizontal offsets by heading depth, from fumadocs-ui: where an entry's text
// starts and where its line is drawn.
function textOffset(depth: number): number {
  if (depth <= 2) return 20;
  if (depth === 3) return 32;
  return 44;
}

function lineOffset(depth: number): number {
  if (depth <= 2) return 8;
  if (depth === 3) return 16;
  return 24;
}

/** The list's measured shape: the line through every entry and each entry's span along it. */
interface Geometry {
  width: number;
  height: number;
  path: string;
  /** Per entry: the top and bottom of its box, and the x of its line. */
  positions: [top: number, bottom: number, x: number][];
}

// The classes on the `#nd-toc` container and the title are the docs layout's
// TOC slot's own (fumadocs-ui `layouts/docs/page/slots/toc.tsx`): the grid
// area, the sticky offset, and the column width it declares for the layout.
const CONTAINER_CLASS =
  "sticky top-(--fd-docs-row-1) h-[calc(var(--fd-docs-height)-var(--fd-docs-row-1))] flex flex-col [grid-area:toc] w-(--fd-toc-width) pt-12 pe-4 pb-2 xl:layout:[--fd-toc-width:268px] max-xl:hidden";

const ENTRY_CLASS =
  "prose relative py-1.5 text-sm scroll-m-4 text-fd-muted-foreground hover:text-fd-accent-foreground transition-colors wrap-anywhere data-[active=true]:text-fd-primary";

/**
 * The docs page's `slots.toc.main`: the desktop table of contents. Takes the
 * slot's `container`, `header`, and `footer` like Fumadocs' own; the `style`
 * and `list` options do not apply, since the list here is not Fumadocs'.
 */
export function TableOfContents({ container, header, footer }: TOCProps): ReactElement {
  const items = useTOCItems();
  const current = useCurrentHeading(items);
  const scrollRef = useRef<HTMLDivElement>(null);

  if (items.length === 0 && !header && !footer) {
    // No list, but the layout still reserves the column, as Fumadocs does.
    return <div id="nd-toc-placeholder" className="hidden xl:layout:[--fd-toc-width:268px]" />;
  }

  return (
    <nav
      id="nd-toc"
      aria-label={TOC_NAV_LABEL}
      {...container}
      className={cx(CONTAINER_CLASS, container?.className)}
    >
      {header}
      <h3
        id="toc-title"
        className="inline-flex items-center gap-1.5 text-sm text-fd-muted-foreground"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-4"
          aria-hidden="true"
        >
          <path d="M21 5H3" />
          <path d="M15 12H3" />
          <path d="M17 19H3" />
        </svg>
        On this page
      </h3>
      <TOCScrollArea ref={scrollRef}>
        {items.length === 0 ? (
          <TOCEmpty />
        ) : (
          <Entries items={items} current={current} scrollRef={scrollRef} />
        )}
      </TOCScrollArea>
      {footer}
    </nav>
  );
}

function Entries({
  items,
  current,
  scrollRef,
}: {
  items: TOCItemType[];
  current: string | undefined;
  scrollRef: React.RefObject<HTMLDivElement | null>;
}): ReactElement {
  const listRef = useRef<HTMLDivElement>(null);
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const activeIndex = items.findIndex((item) => item.url === `#${current}`);

  // Measure the rendered entries into the line the indicator follows: a
  // vertical segment beside each entry, joined by a curve wherever the depth,
  // and so the x offset, changes. Remeasured whenever the list's size changes
  // (the column resizing, an entry wrapping onto a second line).
  const measure = useCallback(() => {
    const list = listRef.current;
    if (!list || list.clientHeight === 0) return;
    const anchors = list.querySelectorAll("a");
    let width = 0;
    let height = 0;
    let path = "";
    const positions: Geometry["positions"] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const anchor = anchors[i];
      if (!item || !anchor) continue;
      const styles = getComputedStyle(anchor);
      const x = lineOffset(item.depth) + 0.5;
      const top = anchor.offsetTop + Number.parseFloat(styles.paddingTop);
      const bottom =
        anchor.offsetTop + anchor.clientHeight - Number.parseFloat(styles.paddingBottom);
      width = Math.max(x + 8, width);
      height = Math.max(height, bottom);
      const previous = positions.at(-1);
      if (previous) {
        const [, upperBottom, upperX] = previous;
        path += ` C ${upperX} ${top - 4} ${x} ${upperBottom + 4} ${x} ${top} L${x} ${bottom}`;
      } else {
        path += ` M${x} ${top} L${x} ${bottom}`;
      }
      positions.push([top, bottom, x]);
    }
    setGeometry({ width, height, path, positions });
  }, [items]);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    measure();
    return () => observer.disconnect();
  }, [measure]);

  // Keep the current entry in view inside the list's own scroll area, centered
  // like Fumadocs does; instantly on first paint or under reduced motion, smoothly after.
  const initialRef = useRef(true);
  useEffect(() => {
    const scrollArea = scrollRef.current;
    const anchor = listRef.current?.querySelectorAll("a")[activeIndex];
    const initial = initialRef.current;
    initialRef.current = false;
    if (!scrollArea || !anchor) return;
    const offset =
      anchor.getBoundingClientRect().top -
      scrollArea.getBoundingClientRect().top +
      scrollArea.scrollTop;
    scrollArea.scrollTo({
      top: offset - (scrollArea.clientHeight - anchor.offsetHeight) / 2,
      behavior: initial || prefersReducedMotion() ? "instant" : "smooth",
    });
  }, [activeIndex, scrollRef]);

  return (
    <div ref={listRef} className="relative flex flex-col">
      {geometry && <Indicator geometry={geometry} items={items} activeIndex={activeIndex} />}
      {items.map((item, index) => (
        <Entry
          key={item.url}
          item={item}
          items={items}
          index={index}
          active={index === activeIndex}
        />
      ))}
    </div>
  );
}

/**
 * The primary-colored copy of the line, clipped to the current entry's span.
 * The clip animates, so the highlight slides along the line from one entry to
 * the next. Clipped to nothing while no heading is current.
 */
function Indicator({
  geometry,
  items,
  activeIndex,
}: {
  geometry: Geometry;
  items: TOCItemType[];
  activeIndex: number;
}): ReactElement {
  const span = geometry.positions[activeIndex];
  const top = span ? `${span[0]}px` : "0";
  const bottom = span ? `${span[1]}px` : "0";
  return (
    <div
      className="absolute top-0 inset-s-0 origin-center rtl:-scale-x-100"
      style={{ width: geometry.width, height: geometry.height }}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${geometry.width} ${geometry.height}`}
        className="absolute transition-[clip-path]"
        aria-hidden="true"
        style={{
          width: geometry.width,
          height: geometry.height,
          clipPath: `polygon(0 ${top}, 100% ${top}, 100% ${bottom}, 0 ${bottom})`,
        }}
      >
        <path d={geometry.path} className="stroke-fd-primary" strokeWidth="1" fill="none" />
        {items.map((item, i) => {
          const position = geometry.positions[i];
          if (item._step === undefined || !position) return null;
          const [itemTop, itemBottom, x] = position;
          return (
            <g key={item.url} transform={`translate(${x}, ${(itemTop + itemBottom) / 2})`}>
              <circle cx="0" cy="0" r="8" className="fill-fd-primary" />
              <text
                textAnchor="middle"
                alignmentBaseline="central"
                dominantBaseline="middle"
                className="fill-fd-primary-foreground font-medium text-xs leading-none font-mono rtl:-scale-x-100"
              >
                {item._step}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** One entry: the link, with the faint line (and step number) drawn beside it. */
function Entry({
  item,
  items,
  index,
  active,
}: {
  item: TOCItemType;
  items: TOCItemType[];
  index: number;
  active: boolean;
}): ReactElement {
  const isFirst = index === 0;
  const isLast = index === items.length - 1;
  const l1 = lineOffset(item.depth);
  const l0 = lineOffset(items[index - 1]?.depth ?? item.depth);
  const l2 = lineOffset(items[index + 1]?.depth ?? item.depth);

  return (
    <a
      data-active={active}
      aria-current={active ? "true" : undefined}
      href={item.url}
      className={cx(ENTRY_CLASS, isFirst && "pt-0", isLast && "pb-0")}
      style={{ paddingInlineStart: textOffset(item.depth) }}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        className={cx(
          "absolute -top-1.5 inset-s-0 bottom-0 h-[calc(100%+--spacing(1.5))] -z-1 rtl:-scale-x-100",
          l1 !== l2 && "h-full bottom-1.5",
        )}
        style={{ width: Math.max(l0, l1) + 9 }}
        aria-hidden="true"
      >
        {l0 !== l1 && (
          <path
            d={`M ${l0 + 0.5} 0 C ${l0 + 0.5} 8 ${l1 + 0.5} 4 ${l1 + 0.5} 12`}
            stroke="black"
            strokeWidth="1"
            fill="none"
            className="stroke-fd-foreground/10"
          />
        )}
        <line
          x1={l1 + 0.5}
          y1={l0 === l1 ? "6" : "12"}
          x2={l1 + 0.5}
          y2="100%"
          strokeWidth="1"
          className="stroke-fd-foreground/10"
        />
        {item._step !== undefined && (
          <g transform={`translate(${l1 + 0.5}, ${l1 === l2 ? "3" : "6"})`}>
            <circle cx="0" cy="50%" r="8" className="fill-fd-muted" />
            <text
              x="0"
              y="50%"
              textAnchor="middle"
              alignmentBaseline="central"
              dominantBaseline="middle"
              className="fill-fd-muted-foreground font-medium text-xs leading-none font-mono rtl:-scale-x-100"
            >
              {item._step}
            </text>
          </g>
        )}
      </svg>
      {item.title}
    </a>
  );
}
