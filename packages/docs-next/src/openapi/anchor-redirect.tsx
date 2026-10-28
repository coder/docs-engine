"use client";

import { useEffect } from "react";

/** Sends a link to an anchor of the old single-page reference on to the page that replaced it, on load or when the hash changes. */
export function AnchorRedirect({ targets }: { targets: Record<string, string> }) {
  useEffect(() => {
    const follow = () => {
      let anchor: string;
      try {
        anchor = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        return;
      }
      const target = Object.hasOwn(targets, anchor) ? targets[anchor] : undefined;
      if (target) window.location.replace(target);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [targets]);
  return null;
}
