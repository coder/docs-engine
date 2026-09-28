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

// fumadocs-ui 16.15 `layouts/docs/slots/sidebar.tsx` has no prop or slot for these, so they go on its DOM.
export function SidebarLandmarks(): null {
  useEffect(() => {
    markSidebars(document);
    const observer = new MutationObserver(() => markSidebars(document));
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
