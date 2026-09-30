import type { AnchorHTMLAttributes, ReactElement } from "react";
import { ExternalLinkMark } from "./icons.js";

/** A link that leaves the docs: a new tab, a safe `rel`, and the external mark. */
export function ExternalLink({
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement>): ReactElement {
  return (
    // Caller props first, so the safe new-tab defaults always win.
    <a {...props} target="_blank" rel="noopener noreferrer">
      {children}
      <ExternalLinkMark className="ml-0.5 inline size-3.5 align-text-top" />
    </a>
  );
}
