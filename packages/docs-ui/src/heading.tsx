"use client";

import { type ComponentPropsWithoutRef, type MouseEvent, useId } from "react";
import { prefersReducedMotion } from "./motion-preference.js";

type Level = "h1" | "h2" | "h3" | "h4" | "h5" | "h6";

export type HeadingProps = ComponentPropsWithoutRef<"h1"> & {
  as: Level;
  /** Also make the heading text a link to its section. */
  textLink?: boolean;
};

const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

function scrollToSection(event: MouseEvent<HTMLAnchorElement>, id: string): void {
  if (event.defaultPrevented || !isPlainClick(event) || prefersReducedMotion()) return;
  const target = document.getElementById(id);
  if (!target) return;
  event.preventDefault();
  const oldURL = window.location.href;
  if (window.location.hash !== `#${id}`) {
    window.history.pushState(null, "", `#${id}`);
    // pushState fires no hashchange; listeners such as the TOC still need one.
    window.dispatchEvent(
      new HashChangeEvent("hashchange", { oldURL, newURL: window.location.href }),
    );
  }
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

/**
 * A docs heading followed by a `#` link to its own section, shown on hover and
 * focus and named after the heading text. Replaces Fumadocs' `Heading`
 * (fumadocs-ui 16.15.14), whose icon beside the text copies the URL instead.
 */
export function Heading({ as: As, textLink = false, children, ...props }: HeadingProps) {
  const textId = useId();
  const { id } = props;
  if (!id) return <As {...props}>{children}</As>;
  const className = ["group/heading flex scroll-m-28 flex-row items-center", props.className]
    .filter(Boolean)
    .join(" ");
  return (
    <As {...props} className={className}>
      {textLink ? (
        <a id={textId} data-card="" href={`#${id}`}>
          {children}
        </a>
      ) : (
        <span id={textId}>{children}</span>
      )}
      {/* oxlint-disable-next-line jsx-a11y/anchor-has-content -- named by aria-labelledby; the # is CSS content so it stays out of the heading text. */}
      <a
        data-heading-anchor=""
        data-card=""
        href={`#${id}`}
        aria-labelledby={textId}
        onClick={(event) => scrollToSection(event, id)}
      />
    </As>
  );
}
