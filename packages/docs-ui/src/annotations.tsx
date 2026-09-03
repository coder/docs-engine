import { Callout } from "fumadocs-ui/components/callout";
import type { ReactNode } from "react";

/**
 * Presentational wrappers for conditional content. They carry no context and
 * no logic: the compile step (static surfaces) or the runtime `Premium` /
 * `Experimental` components decide whether and how to render them.
 */

/** A premium block for a reader without a premium license: label plus body. */
export function PremiumNote({ children }: { children?: ReactNode }) {
  return (
    <section data-annotation="premium" className="docs-annotation docs-annotation-premium">
      <span className="docs-annotation-label">Premium</span>
      {children}
    </section>
  );
}

/** The callout inside a PremiumNote/Premium; its children are the page's callout Markdown. */
export function PremiumCallout({ children }: { children?: ReactNode }) {
  return (
    <Callout type="info" title="Premium feature">
      {children}
    </Callout>
  );
}

/**
 * The feature-stages page as the corpus routes it, for a surface served at the
 * site root. It is only the default: the compile step sets `href` on every
 * `ExperimentalNote` it emits, carrying the version prefix of the page being
 * read, so an archived version's block links within that version.
 */
export const FEATURE_STAGES_HREF = "/install/releases/feature-stages";

/** An experimental block: label naming the flag, then the body. */
export function ExperimentalNote({
  flag,
  displayName,
  href = FEATURE_STAGES_HREF,
  children,
}: {
  flag: string;
  displayName: string;
  href?: string;
  children?: ReactNode;
}) {
  return (
    <section data-annotation="experimental" className="docs-annotation docs-annotation-experimental">
      <Callout type="warn" title={`Experimental: ${displayName}`}>
        This feature is behind the <code>{flag}</code> experiment flag and is not enabled by
        default. See <a href={href}>feature stages</a> for how to enable it.
      </Callout>
      {children}
    </section>
  );
}
