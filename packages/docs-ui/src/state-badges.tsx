import { DOC_STATES, DOC_STATE_ROUTES, type DocStateLink, isDocState } from "@coder/docs-config";
import Link from "fumadocs-core/link";
import type { ReactElement } from "react";

/**
 * The in-site href for a state's link target: the version's URL prefix (the
 * loader's `baseUrl`, `""` or `"/"` for the mainline and `/@2.36` for a line)
 * followed by the corpus route. Next prepends its own `basePath` when the link
 * renders through its `Link`, so the value carries none.
 */
export function stateBadgeHref(link: DocStateLink, versionBase = ""): string {
  const base = versionBase.endsWith("/") ? versionBase.slice(0, -1) : versionBase;
  return `${base}/${DOC_STATE_ROUTES[link]}`;
}

/**
 * The manifest `state` pills of a page (Premium, Early Access, Beta, ...), in
 * manifest order, skipping any value `DOC_STATES` does not know.
 *
 * `sidebar` renders plain spans: the pills sit inside the sidebar item's own
 * anchor, where a nested link would be invalid, and the item is the link.
 * `title` renders under the page title, so a state with a link target becomes
 * a link into the version being read: `fumadocs-core/link`, which the host's
 * framework provider resolves to its own `Link` (Next's, in the apps), so the
 * host's base path is applied. `hasRoute` says whether the version holds the
 * target page; a version without it renders that pill as a span rather than a
 * link to a 404.
 */
export function StateBadges({
  states,
  variant,
  versionBase = "",
  hasRoute = () => true,
}: {
  states: readonly string[] | undefined;
  variant: "sidebar" | "title";
  versionBase?: string;
  hasRoute?: (route: string) => boolean;
}): ReactElement | null {
  const known = (states ?? []).filter(isDocState);
  if (known.length === 0) return null;
  const pills = known.map((id) => {
    const state = DOC_STATES[id];
    const shared = {
      className: "docs-state-pill",
      "data-state": id,
      "data-tone": state.tone,
      "data-variant": variant,
    };
    if (variant === "sidebar") {
      return (
        <span key={id} {...shared} aria-label={state.label}>
          {state.label}
        </span>
      );
    }
    if (state.link && hasRoute(DOC_STATE_ROUTES[state.link])) {
      return (
        <Link key={id} {...shared} href={stateBadgeHref(state.link, versionBase)}>
          {state.label}
        </Link>
      );
    }
    return (
      <span key={id} {...shared}>
        {state.label}
      </span>
    );
  });
  if (variant === "sidebar") return <>{pills}</>;
  return (
    <div className="docs-state-pills" data-state-pills="title">
      {pills}
    </div>
  );
}
