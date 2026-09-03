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

/** An experimental block: label naming the flag, then the body. */
export function ExperimentalNote({
  flag,
  displayName,
  children,
}: {
  flag: string;
  displayName: string;
  children?: ReactNode;
}) {
  return (
    <section data-annotation="experimental" className="docs-annotation docs-annotation-experimental">
      <Callout type="warn" title={`Experimental: ${displayName}`}>
        This feature is behind the <code>{flag}</code> experiment flag and is not enabled by
        default. See <a href="/install/releases/feature-stages">feature stages</a> for how to
        enable it.
      </Callout>
      {children}
    </section>
  );
}
