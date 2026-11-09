"use client";

import {
  type ComponentPropsWithoutRef,
  type MouseEvent,
  type ReactNode,
  isValidElement,
} from "react";
import { followSectionLink } from "./section-scroll.js";

type Level = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

export type HeadingProps = ComponentPropsWithoutRef<"h1"> & {
  as: Level;
  /** Also make the heading text a link to its section. */
  textLink?: boolean;
};

/** The text a reader sees in rendered children, with whitespace collapsed. */
export function plainText(node: ReactNode): string {
  const walk = (child: ReactNode): string => {
    if (typeof child === "string" || typeof child === "number") return String(child);
    if (Array.isArray(child)) return child.map(walk).join("");
    if (isValidElement<{ children?: ReactNode }>(child)) return walk(child.props.children);
    return "";
  };
  return walk(node).replace(/\s+/g, " ").trim();
}

/**
 * A docs heading with a `#` link to its own section beside it, shown on hover and
 * focus. The link sits outside the heading, so its name, visually hidden text,
 * isn't added to the heading's. Replaces Fumadocs' `Heading` (fumadocs-ui
 * 16.15.14), whose icon beside the text copies the URL instead.
 */
export function Heading({ as: As, textLink = false, children, ...props }: HeadingProps) {
  const { id } = props;
  if (!id) return <As {...props}>{children}</As>;
  const className = ["scroll-m-28", props.className].filter(Boolean).join(" ");
  const follow = (event: MouseEvent<HTMLAnchorElement>) =>
    followSectionLink(event, event.currentTarget);
  return (
    <div data-heading="">
      <As {...props} className={className}>
        {textLink ? (
          <a data-card="" href={`#${id}`} onClick={follow}>
            {children}
          </a>
        ) : (
          children
        )}
      </As>
      <a
        data-heading-anchor=""
        data-card=""
        href={`#${id}`}
        title="Link to this section"
        onClick={follow}
      >
        <span className="sr-only">{plainText(children)}</span>
      </a>
    </div>
  );
}
