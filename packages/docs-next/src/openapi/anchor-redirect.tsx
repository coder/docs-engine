"use client";

import { useEffect } from "react";

/** Sends a link to an anchor of the old single-page reference on to the page that replaced it. */
export function AnchorRedirect({ targets }: { targets: Record<string, string> }) {
  useEffect(() => {
    const anchor = decodeURIComponent(window.location.hash.slice(1));
    const target = anchor ? targets[anchor] : undefined;
    if (target) window.location.replace(target);
  }, [targets]);
  return null;
}
