"use client";

import { useEffect } from "react";

// The desktop sidebar and the mobile drawer each hold their own copy of the tree.
const SIDEBARS = "#nd-sidebar, #nd-sidebar-mobile";

export const SIDEBAR_NAV_LABEL = "Documentation";

/** Makes each sidebar's page tree a navigation landmark and its `data-active` link the current page. */
export function markSidebars(root: ParentNode): void {
  for (const sidebar of root.querySelectorAll(SIDEBARS)) {
    const tree = sidebar.querySelector("[data-radix-scroll-area-viewport]");
    if (tree && tree.getAttribute("role") !== "navigation") {
      tree.setAttribute("role", "navigation");
      tree.setAttribute("aria-label", SIDEBAR_NAV_LABEL);
    }
    for (const link of sidebar.querySelectorAll("a[data-active]")) {
      if (link.getAttribute("data-active") === "true") link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }
}

// fumadocs-ui 16.17.9 `layouts/docs/slots/sidebar.tsx` has no prop or slot for these, so they go on its DOM.
export function SidebarLandmarks(): null {
  useEffect(() => {
    markSidebars(document);
    const observer = new MutationObserver((records) => {
      if (records.some(touchesSidebar)) markSidebars(document);
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-active"],
    });
    return () => observer.disconnect();
  }, []);
  return null;
}

/**
 * Whether a mutation record could have changed a sidebar: an attribute change
 * on a node inside one, or a node added that is or holds one (the drawer's
 * lazy mount). Filters out the far more common unrelated mutations the
 * observer's broad `document.body` subtree also sees: search-dialog results,
 * copy-button icon swaps, and the TOC's own `data-active` highlight, which
 * would otherwise rescan both sidebar trees on every one of them.
 */
function touchesSidebar(record: MutationRecord): boolean {
  if (record.type === "attributes") {
    return record.target instanceof Element && record.target.closest(SIDEBARS) !== null;
  }
  for (const node of record.addedNodes) {
    if (!(node instanceof Element)) continue;
    if (node.matches(SIDEBARS) || node.querySelector(SIDEBARS)) return true;
  }
  return false;
}
