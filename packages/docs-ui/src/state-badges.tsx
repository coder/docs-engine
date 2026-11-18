import { DOC_STATES, type DocStateId, isDocState } from "@coder/docs-config/client";
import type { ReactElement } from "react";

/**
 * The `state` values `DOC_STATES` knows, in manifest order.
 */
export function knownDocStates(states: readonly string[] | undefined): DocStateId[] {
  return (states ?? []).filter(isDocState);
}

/**
 * The attributes every pill carries, whichever element renders it: the theme
 * styles `.docs-state-pill` by `data-tone` and `data-variant`.
 */
export function statePillAttributes(id: DocStateId, variant: "sidebar" | "title") {
  return {
    className: "docs-state-pill",
    "data-state": id,
    "data-tone": DOC_STATES[id].tone,
    "data-variant": variant,
  };
}

/**
 * The manifest `state` pills of a page (Premium, Early Access, Beta, ...) as
 * plain spans, in manifest order, skipping any value `DOC_STATES` does not
 * know. This is the sidebar's variant: the pills sit inside the sidebar item's
 * own anchor, where a nested link would be invalid, and the item is the link.
 * One wrapper holds them all, so the theme can stack two or more at the item's
 * end as a single flex item instead of letting each one take width from the
 * page name.
 *
 * The loader plugin brings this module into the apps' route handlers
 * (`api/search` and the llms routes) through `lib/sources`, so it keeps to
 * plain spans and imports no client-boundary module: no `next/*`, no
 * `fumadocs-core/link`. The linked variant under the page title lives in
 * `./state-badge-links.tsx`.
 */
export function StateBadges({
  states,
}: {
  states: readonly string[] | undefined;
}): ReactElement | null {
  const known = knownDocStates(states);
  if (known.length === 0) return null;
  return (
    <span className="docs-state-pills-sidebar">
      {known.map((id) => {
        const { label, shortLabel } = DOC_STATES[id];
        return (
          <span
            key={id}
            {...statePillAttributes(id, "sidebar")}
            aria-label={label}
            title={shortLabel ? label : undefined}
          >
            {shortLabel ?? label}
          </span>
        );
      })}
    </span>
  );
}
