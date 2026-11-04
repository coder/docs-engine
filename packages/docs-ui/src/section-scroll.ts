import { prefersReducedMotion } from "./motion-preference.js";

/** The parts of a React or DOM click event the section scroll reads. */
export interface SectionLinkClick {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}

const HIDDEN =
  '[hidden], [inert], [role="tabpanel"][data-state="inactive"], details:not([open]) > :not(summary)';

function decodeFragment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function sectionTarget(link: HTMLAnchorElement): HTMLElement | null {
  const url = new URL(link.href, window.location.href);
  const here = window.location;
  if (url.origin !== here.origin || url.pathname !== here.pathname || url.search !== here.search) {
    return null;
  }
  const id = decodeFragment(url.hash.slice(1));
  if (!id) return null;
  const target = document.getElementById(id);
  // A hidden target, such as a heading in an inactive tab, is left to the reveal handlers.
  return target && !target.closest(HIDDEN) ? target : null;
}

/**
 * Scrolls smoothly to the section a same-page `#id` link names and records the
 * fragment, unless motion is reduced, the click is modified, or the target is
 * missing or hidden; those are left to the browser's own jump. Returns whether
 * it took over the click.
 */
export function followSectionLink(event: SectionLinkClick, link: HTMLAnchorElement): boolean {
  if (event.defaultPrevented || event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (prefersReducedMotion()) return false;
  const target = sectionTarget(link);
  if (!target) return false;
  event.preventDefault();
  if (decodeFragment(window.location.hash.slice(1)) !== target.id) {
    const oldURL = window.location.href;
    window.history.pushState(null, "", `#${target.id}`);
    // pushState fires no hashchange; the TOC and other fragment listeners still need one.
    window.dispatchEvent(
      new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }),
    );
  }
  target.scrollIntoView({ behavior: "smooth", block: "start" });
  return true;
}
