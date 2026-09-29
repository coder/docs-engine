"use client";

import { useEffect } from "react";

const SKIP_LINK_SELECTOR = ".docs-skip-link";
const TARGET_ID = "nd-page";

/**
 * Gives the target a temporary `tabindex="-1"`, removed again on blur, so the
 * browser's own fragment navigation (triggered right after this handler
 * returns) can focus it. Exported so a test can drive it without a real
 * click.
 */
export function prepareSkipTarget(doc: Document = document): void {
  const target = doc.getElementById(TARGET_ID);
  if (!(target instanceof HTMLElement) || target.hasAttribute("tabindex")) return;
  target.setAttribute("tabindex", "-1");
  target.addEventListener("blur", () => target.removeAttribute("tabindex"), { once: true });
}

/**
 * Focuses `#nd-page` only when the "Skip to content" link is used (the
 * GOV.UK Frontend pattern), rather than a permanent `tabindex="-1"` on the
 * whole article. A click focuses the nearest focusable ancestor, so a
 * permanent tabindex there would make every mouse click on the article's
 * text focus it too: Tab would then jump back to the top instead of
 * continuing from the click, and some screen reader and browser
 * combinations announce the whole article on a container focus.
 */
export function SkipLinkFocus(): null {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(SKIP_LINK_SELECTOR)) {
        prepareSkipTarget();
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
