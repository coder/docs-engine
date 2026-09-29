"use client";

import { type ReactElement, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Track, type TrackItem, type TrackSpan, bendingTrack } from "./bending-track.js";

/** Set on a sidebar's scroll content while the track is drawn in it. */
export const TRACK_ATTRIBUTE = "data-sidebar-track";

// Pages and folder rows nested in an open folder; top-level rows have no room beside them for a line.
const ITEMS = "[data-folder-content] :is(a[data-active], [data-folder-trigger])";
const CONTENT = "[data-folder-content]";

/** Where a depth's segment sits: 2.5 spacing units short of that depth's text, as Fumadocs' straight guide did at depth 1. */
export function sidebarLineX(depth: number): number {
  return 12 * depth - 2;
}

/** The sidebar tree's track and the current page's span on it. */
export interface SidebarGeometry extends Track {
  active?: TrackSpan;
}

/**
 * Measures the entries under `content` (the scroll area's content box) into
 * the track: each entry's text line, at its folder's depth, one run per
 * top-level section. An entry is clipped to every folder it is nested in, so
 * a folder that is opening or closing draws only as much track as it shows.
 */
export function measureSidebarTrack(content: Element): SidebarGeometry | null {
  const box = content.getBoundingClientRect();
  if (box.height === 0) return null;
  const folderBottoms = new Map<Element, number>();
  const bottomOf = (folder: Element) => {
    let bottom = folderBottoms.get(folder);
    if (bottom === undefined) {
      bottom = folder.getBoundingClientRect().bottom;
      folderBottoms.set(folder, bottom);
    }
    return bottom;
  };
  const sections = new Map<Element, number>();
  const items: TrackItem[] = [];
  const elements: Element[] = [];
  for (const element of content.querySelectorAll(ITEMS)) {
    const folder = element.closest(CONTENT);
    if (!folder) continue;
    const depth = Number(folder.getAttribute("data-folder-content")) || 1;
    const rect = element.getBoundingClientRect();
    const styles = getComputedStyle(element);
    const top = rect.top + Number.parseFloat(styles.paddingTop);
    let bottom = rect.bottom - Number.parseFloat(styles.paddingBottom);
    let outermost = folder;
    for (let f: Element | null = folder; f; f = f.parentElement?.closest(CONTENT) ?? null) {
      bottom = Math.min(bottom, bottomOf(f));
      outermost = f;
    }
    if (bottom <= top) continue;
    let section = sections.get(outermost);
    if (section === undefined) {
      section = sections.size;
      sections.set(outermost, section);
    }
    items.push({ top: top - box.top, height: bottom - top, depth, section });
    elements.push(element);
  }
  const track = bendingTrack(items, sidebarLineX);
  const current = elements.findIndex(
    (element) =>
      element.getAttribute("aria-current") === "page" ||
      element.getAttribute("data-active") === "true",
  );
  return { ...track, active: track.spans[current] };
}

function sameGeometry(a: SidebarGeometry | null, b: SidebarGeometry | null): boolean {
  return (
    a?.path === b?.path &&
    a?.width === b?.width &&
    a?.height === b?.height &&
    a?.active?.top === b?.active?.top &&
    a?.active?.bottom === b?.active?.bottom
  );
}

/**
 * The sidebar tree's guide, drawn like the "On this page" list: one faint line
 * past every open entry, stepping in and out with the nesting, and a
 * primary-colored copy clipped to the current page. Rendered into each of
 * Fumadocs' desktop (`#nd-sidebar`) and drawer (`#nd-sidebar-mobile`) trees
 * from their footer slot, and portalled into the tree's scroll content so it
 * scrolls with the entries. Remeasured when the tree resizes (a folder opening
 * or closing, the sidebar's width, fonts loading) or its entries change.
 */
export function SidebarTrack(): ReactElement {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [content, setContent] = useState<HTMLElement | null>(null);
  const [geometry, setGeometry] = useState<SidebarGeometry | null>(null);

  useEffect(() => {
    const sidebar = anchorRef.current?.closest("#nd-sidebar, #nd-sidebar-mobile");
    const viewport = sidebar?.querySelector("[data-radix-scroll-area-viewport]");
    const target = viewport?.firstElementChild;
    if (!(target instanceof HTMLElement)) return;
    target.style.position = "relative";
    target.setAttribute(TRACK_ATTRIBUTE, "");
    setContent(target);

    let frame = 0;
    const update = () => {
      frame = 0;
      const next = measureSidebarTrack(target);
      setGeometry((previous) => (sameGeometry(previous, next) ? previous : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    const resize = new ResizeObserver(schedule);
    resize.observe(target);
    const mutation = new MutationObserver((records) => {
      const own = (node: Node) =>
        (node instanceof Element ? node : node.parentElement)?.closest("[data-track-svg]");
      if (records.some((record) => !own(record.target))) schedule();
    });
    mutation.observe(target, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-active", "aria-current", "data-state"],
    });
    document.fonts?.ready.then(schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
      target.removeAttribute(TRACK_ATTRIBUTE);
      target.style.removeProperty("position");
    };
  }, []);

  return (
    <>
      <span ref={anchorRef} hidden />
      {content && geometry ? createPortal(<TrackGraphic geometry={geometry} />, content) : null}
    </>
  );
}

function TrackGraphic({ geometry }: { geometry: SidebarGeometry }): ReactElement {
  const { width, height, path, active } = geometry;
  return (
    <div
      data-track-svg=""
      aria-hidden="true"
      className="pointer-events-none absolute top-0 inset-s-0 origin-center rtl:-scale-x-100"
      style={{ width, height }}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${width} ${height}`}
        className="absolute"
        style={{ width, height }}
        aria-hidden="true"
      >
        <path d={path} className="stroke-fd-foreground/10" strokeWidth="1" fill="none" />
      </svg>
      {active ? (
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox={`0 0 ${width} ${height}`}
          data-track-thumb=""
          className="absolute transition-[clip-path]"
          aria-hidden="true"
          style={{
            width,
            height,
            clipPath: `polygon(0 ${active.top}px, 100% ${active.top}px, 100% ${active.bottom}px, 0 ${active.bottom}px)`,
          }}
        >
          <path d={path} className="stroke-fd-primary" strokeWidth="1" fill="none" />
        </svg>
      ) : null}
    </div>
  );
}
