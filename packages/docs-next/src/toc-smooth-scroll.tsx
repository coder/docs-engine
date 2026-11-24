"use client";

import { followSectionLink } from "@coder/docs-ui";
import { useEffect } from "react";

/** The "On this page" entries: the desktop list and the small-screen one under the title. */
export const TOC_LINK_SELECTOR = '#nd-toc a[href^="#"], [data-inline-toc] a[href^="#"]';

/** Scrolls smoothly to a heading picked from either table of contents, unless motion is reduced. */
export function TocSmoothScroll(): null {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>(TOC_LINK_SELECTOR)
          : null;
      if (link) followSectionLink(event, link);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
