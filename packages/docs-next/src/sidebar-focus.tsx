"use client";

import { useEffect } from "react";

const PANEL_TRIGGER = "[data-sidebar-panel] button[data-collapsed]";
const SIDEBAR_TRIGGER = "#nd-sidebar button[data-collapsed]";

/**
 * Called after `#nd-sidebar` flips `data-collapsed`: if focus was in the part
 * of the chrome that just hid (or already fell to the body), move it to the
 * toggle that is now visible, so keyboard users keep their place.
 */
export function restoreSidebarFocus(sidebar: HTMLElement): void {
  const doc = sidebar.ownerDocument;
  const collapsed = sidebar.getAttribute("data-collapsed") === "true";
  const hidden = collapsed ? sidebar : doc.querySelector("[data-sidebar-panel]");
  const active = doc.activeElement;
  if (active && active !== doc.body && !hidden?.contains(active)) return;
  doc
    .querySelector<HTMLElement>(collapsed ? PANEL_TRIGGER : SIDEBAR_TRIGGER)
    ?.focus({ preventScroll: true });
}

export function SidebarFocus(): null {
  useEffect(() => {
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (record.target instanceof HTMLElement && record.target.id === "nd-sidebar") {
          restoreSidebarFocus(record.target);
          return;
        }
      }
    });
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-collapsed"],
    });
    return () => observer.disconnect();
  }, []);
  return null;
}
