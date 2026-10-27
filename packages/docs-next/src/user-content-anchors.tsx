"use client";

import { USER_CONTENT_PREFIX } from "@coder/docs-config/client";
import { prefersReducedMotion } from "@coder/docs-ui";
import { usePathname } from "fumadocs-core/framework";
import { useEffect } from "react";

// Frames to wait for a tab switch to render before scrolling regardless.
const MAX_WAIT_FRAMES = 10;

function fragmentCandidates(hash: string): string[] {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw) return [];
  try {
    const decoded = decodeURIComponent(raw);
    return decoded === raw ? [raw] : [decoded, raw];
  } catch {
    return [raw];
  }
}

function byIdOrName(doc: Document, value: string): Element | null {
  return doc.getElementById(value) ?? doc.getElementsByName(value)[0] ?? null;
}

// The browser's own fragment lookup: an id, or else only an `<a name>`.
function indicatedElement(doc: Document, value: string): Element | null {
  return (
    doc.getElementById(value) ??
    [...doc.getElementsByName(value)].find((element) => element.localName === "a") ??
    null
  );
}

/**
 * The sanitizer-prefixed raw-HTML anchor a URL fragment names, or null when
 * the fragment already resolves to an element of its own (a heading or tab
 * always wins) or names nothing.
 */
export function userContentTarget(hash: string, doc: Document = document): Element | null {
  const candidates = fragmentCandidates(hash);
  if (candidates.some((value) => indicatedElement(doc, value))) return null;
  for (const value of candidates) {
    const target = byIdOrName(doc, USER_CONTENT_PREFIX + value);
    if (target) return target;
  }
  return null;
}

function storageSnapshot(storage: Storage): Map<string, string> {
  const entries = new Map<string, string>();
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null) entries.set(key, storage.getItem(key) ?? "");
  }
  return entries;
}

function restoreStorage(storage: Storage, snapshot: Map<string, string>): void {
  for (const key of storageSnapshot(storage).keys()) {
    if (!snapshot.has(key)) storage.removeItem(key);
  }
  for (const [key, value] of snapshot) {
    if (storage.getItem(key) !== value) storage.setItem(key, value);
  }
}

// Tabs save a click as the reader's choice; a deep link's reveal is one-off.
function withoutSavingChoice(win: Window, activate: () => void): void {
  let stores: [Storage, Map<string, string>][] = [];
  try {
    stores = [win.sessionStorage, win.localStorage].map((storage) => [
      storage,
      storageSnapshot(storage),
    ]);
  } catch {}
  activate();
  try {
    for (const [storage, snapshot] of stores) restoreStorage(storage, snapshot);
  } catch {}
}

function isHiddenTabPanel(element: Element): boolean {
  return (
    element.getAttribute("role") === "tabpanel" &&
    (element.hasAttribute("hidden") || element.getAttribute("data-state") === "inactive")
  );
}

function tabFor(panel: Element, doc: Document): HTMLElement | null {
  for (const id of (panel.getAttribute("aria-labelledby") ?? "").split(/\s+/)) {
    const label = id ? doc.getElementById(id) : null;
    if (label instanceof HTMLElement && label.getAttribute("role") === "tab") return label;
  }
  if (!panel.id) return null;
  for (const tab of doc.querySelectorAll<HTMLElement>('[role="tab"]')) {
    if (tab.getAttribute("aria-controls") === panel.id) return tab;
  }
  return null;
}

function ancestorsOutermostFirst(target: Element): Element[] {
  const ancestors: Element[] = [];
  for (let element = target.parentElement; element; element = element.parentElement) {
    ancestors.unshift(element);
  }
  return ancestors;
}

/** Opens every closed `<details>` and inactive tab panel around the target. */
export function revealTarget(target: Element, doc: Document = document): void {
  for (const element of ancestorsOutermostFirst(target)) {
    if (element instanceof HTMLDetailsElement && !element.open) {
      element.open = true;
    } else if (isHiddenTabPanel(element)) {
      const tab = tabFor(element, doc);
      if (!tab) continue;
      withoutSavingChoice(doc.defaultView ?? window, () => {
        // Radix triggers activate on mousedown; other tab widgets on click.
        tab.dispatchEvent(
          new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }),
        );
        tab.click();
      });
    }
  }
}

function isShown(target: Element): boolean {
  return ancestorsOutermostFirst(target).every(
    (element) =>
      !element.hasAttribute("hidden") &&
      !isHiddenTabPanel(element) &&
      !(element instanceof HTMLDetailsElement && !element.open),
  );
}

/**
 * Sends a `#foo` link to the raw `<a id="foo">` or `<a name="foo">` the
 * sanitizer renamed `user-content-foo`, on load, on `hashchange` and after a
 * client-side navigation, opening any tab or `<details>` it sits in first.
 */
export function UserContentAnchors(): null {
  const pathname = usePathname();

  useEffect(() => {
    let frame = 0;
    const follow = (initial: boolean) => {
      cancelAnimationFrame(frame);
      const target = userContentTarget(window.location.hash);
      if (!target) return;
      revealTarget(target);
      const behavior = initial || prefersReducedMotion() ? "instant" : "smooth";
      let waited = 0;
      const scroll = () => {
        if (!isShown(target) && waited++ < MAX_WAIT_FRAMES) {
          frame = requestAnimationFrame(scroll);
          return;
        }
        target.scrollIntoView({ block: "start", behavior });
      };
      frame = requestAnimationFrame(scroll);
    };
    const onHashChange = () => follow(false);

    follow(true);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [pathname]);

  return null;
}
