"use client";

import { useSidebar } from "fumadocs-ui/components/sidebar/base";
import { useEffect } from "react";

const VIEWPORT = ":is(#nd-sidebar, #nd-sidebar-mobile) [data-radix-scroll-area-viewport]";

/**
 * Mounts the sidebar's overlay scrollbar when the nav tree overflows, without
 * waiting for the reader to scroll. Fumadocs renders the tree in a Radix
 * ScrollArea of `type="scroll"`, which mounts its scrollbar only after the
 * viewport's scroll position changes and passes no prop to change that type.
 * So this moves the viewport one pixel inside a task and puts it back inside
 * the resulting scroll event, before the frame paints: Radix sees a scroll and
 * mounts its scrollbar, and the tree is never drawn anywhere else. The theme
 * (`@coder/docs-theme`) keeps the scrollbar mounted once Radix hides it.
 *
 * The scrollbar is absolutely positioned inside the scroll area, so mounting
 * it moves nothing. Returns `true` when it nudged the viewport.
 */
export function revealSidebarScrollbar(viewport: HTMLElement): boolean {
  const vertical = viewport.parentElement?.querySelector(':scope > [data-orientation="vertical"]');
  const max = viewport.scrollHeight - viewport.clientHeight;
  if (vertical || max < 1) return false;
  const top = viewport.scrollTop;
  viewport.addEventListener(
    "scroll",
    () => {
      requestAnimationFrame(() => {
        viewport.scrollTop = top;
      });
    },
    { once: true },
  );
  viewport.scrollTop = top + 1 <= max ? top + 1 : top - 1;
  return true;
}

/**
 * Keeps the sidebar's overlay scrollbar on screen whenever the nav tree
 * overflows: at load, and again when expanding a folder makes a short tree
 * overflow. Rendered inside `DocsLayout`'s sidebar slots (`shell.tsx`'s
 * footer) rather than beside it, so a fresh instance mounts with each of
 * Fumadocs' desktop (`#nd-sidebar`) and mobile drawer (`#nd-sidebar-mobile`)
 * trees instead of one instance stuck on whichever existed at first mount.
 * `mode` and `open` (from `useSidebar`) are dependencies so the drawer's
 * instance, which Fumadocs keeps mounted across opens and closes, re-checks
 * the tree every time it opens rather than only once. Renders nothing.
 */
export function SidebarScrollbar(): null {
  const { mode, open } = useSidebar();
  // biome-ignore lint/correctness/useExhaustiveDependencies: mode and open force a re-check on drawer open/close and mode switches; the effect body only reads the DOM.
  useEffect(() => {
    const viewport = document.querySelector<HTMLElement>(VIEWPORT);
    if (!viewport) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => revealSidebarScrollbar(viewport), 0);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [mode, open]);
  return null;
}
