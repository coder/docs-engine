import {
  DOC_STATES,
  DOC_STATE_ROUTES,
  type DocStateId,
  type DocStateLink,
  isDocState,
} from "@coder/docs-config/client";
import Link from "fumadocs-core/link";
import type { ReactElement } from "react";

/**
 * The in-site href for a state's link target: the version's URL prefix (the
 * loader's `baseUrl`, `""` or `"/"` for the mainline and `/v2.36` for a line)
 * followed by the corpus route. Next prepends its own `basePath` when the link
 * renders through its `Link`, so the value carries none.
 */
export function stateBadgeHref(link: DocStateLink, versionBase = ""): string {
  const base = versionBase.endsWith("/") ? versionBase.slice(0, -1) : versionBase;
  return `${base}/${DOC_STATE_ROUTES[link]}`;
}

function pillAttributes(id: DocStateId) {
  return {
    className: "docs-state-pill",
    "data-state": id,
    "data-tone": DOC_STATES[id].tone,
    "data-variant": "title",
  };
}

/**
 * The manifest `state` pills of a page under its title, in manifest order,
 * skipping any value `DOC_STATES` does not know. A state with a link target
 * becomes a link into the version being read: `fumadocs-core/link`, which the
 * host's framework provider resolves to its own `Link` (Next's, in the apps),
 * so the host's base path is applied. `hasRoute` says whether the version
 * holds the target page; a version without it renders that pill as a span
 * rather than a link to a 404. The sidebar shows no pills.
 */
export function StateBadgeLinks({
  states,
  versionBase = "",
  hasRoute = () => true,
}: {
  states: readonly string[] | undefined;
  versionBase?: string;
  hasRoute?: (route: string) => boolean;
}): ReactElement | null {
  const known = (states ?? []).filter(isDocState);
  if (known.length === 0) return null;
  return (
    <div className="docs-state-pills" data-state-pills="title">
      {known.map((id) => {
        const state = DOC_STATES[id];
        const shared = pillAttributes(id);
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
      })}
    </div>
  );
}
