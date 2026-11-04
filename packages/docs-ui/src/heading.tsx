"use client";

import { type ComponentPropsWithoutRef, type ReactNode, isValidElement, useId } from "react";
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
 * A docs heading followed by a `#` link to its own section, shown on hover and
 * focus. Its `title` is the heading text, which is both its tooltip and its
 * accessible name; an `aria-label` as well would expose the same text again as
 * its description. Replaces Fumadocs' `Heading` (fumadocs-ui 16.15.14), whose
 * icon beside the text copies the URL instead.
 */
export function Heading({ as: As, textLink = false, children, ...props }: HeadingProps) {
  const textId = useId();
  const { id } = props;
  if (!id) return <As {...props}>{children}</As>;
  const className = ["group/heading flex scroll-m-28 flex-row items-center", props.className]
    .filter(Boolean)
    .join(" ");
  return (
    // Labelled by its text so the # link's name isn't added to the heading's.
    <As {...props} aria-labelledby={props["aria-labelledby"] ?? textId} className={className}>
      {textLink ? (
        <a
          id={textId}
          data-card=""
          href={`#${id}`}
          onClick={(event) => followSectionLink(event, event.currentTarget)}
        >
          {children}
        </a>
      ) : (
        <span id={textId}>{children}</span>
      )}
      {/* oxlint-disable-next-line jsx-a11y/anchor-has-content, jsx-a11y/control-has-associated-label -- the title names it; an aria-label would repeat it as the description. */}
      <a
        data-heading-anchor=""
        data-card=""
        href={`#${id}`}
        title={plainText(children)}
        onClick={(event) => followSectionLink(event, event.currentTarget)}
      />
    </As>
  );
}
