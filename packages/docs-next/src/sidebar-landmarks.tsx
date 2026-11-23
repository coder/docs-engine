"use client";

import { useEffect } from "react";

// The desktop sidebar and the mobile drawer each hold their own copy of the tree.
const SIDEBARS = "#nd-sidebar, #nd-sidebar-mobile";

export const SIDEBAR_NAV_LABEL = "Documentation";

/** Makes each sidebar's page tree a navigation landmark; the links render their own `aria-current`. */
export function markSidebars(root: ParentNode): void {
  for (const sidebar of root.querySelectorAll(SIDEBARS)) {
    const tree = sidebar.querySelector("[data-radix-scroll-area-viewport]");
    if (tree && tree.getAttribute("role") !== "navigation") {
      tree.setAttribute("role", "navigation");
      tree.setAttribute("aria-label", SIDEBAR_NAV_LABEL);
    }
  }
}

// fumadocs-ui 16.19.0 `layouts/docs/slots/sidebar.tsx` has no prop or slot for the landmark, so it goes on its DOM.
export function SidebarLandmarks(): null {
  useEffect(() => {
    markSidebars(document);
    const observer = new MutationObserver((records) => {
      if (records.some(addsSidebar)) markSidebars(document);
    });
    observer.observe(document.body, { subtree: true, childList: true });
    return () => observer.disconnect();
  }, []);
  return null;
}

/**
 * Whether a mutation record added a node that is or holds a sidebar (the
 * drawer's lazy mount). Filters out the far more common unrelated mutations
 * the observer's broad `document.body` subtree also sees, such as
 * search-dialog results and copy-button icon swaps.
 */
function addsSidebar(record: MutationRecord): boolean {
  for (const node of record.addedNodes) {
    if (!(node instanceof Element)) continue;
    if (node.matches(SIDEBARS) || node.querySelector(SIDEBARS)) return true;
  }
  return false;
}
