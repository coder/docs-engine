/**
 * The availability states coder/coder's `docs/manifest.json` tags a page with
 * (`"state": ["premium"]`), as the classic site renders them: a pill with a
 * label, a colour tone, and for most states a link to the page that explains
 * the term (the feature-stages page or the licensing page).
 */

export type DocStateTone = "purple" | "sky" | "orange" | "red" | "teal";

export type DocStateLink = "feature-stages" | "licensing";

export interface DocState {
  label: string;
  /** A shorter label for the sidebar, where the full one would wrap. */
  shortLabel?: string;
  tone: DocStateTone;
  link?: DocStateLink;
}

const alpha: DocState = { label: "Alpha", tone: "orange", link: "feature-stages" };
const experimental: DocState = { label: "Experimental", tone: "orange", link: "feature-stages" };
const earlyAccess: DocState = {
  label: "Early Access",
  shortLabel: "EA",
  tone: "orange",
  link: "feature-stages",
};
const beta: DocState = { label: "Beta", tone: "sky", link: "feature-stages" };
const deprecated: DocState = { label: "Deprecated", tone: "red" };
const enterprise: DocState = { label: "Enterprise", tone: "teal", link: "licensing" };
const premium: DocState = { label: "Premium", tone: "purple", link: "licensing" };
const aiGovernanceAddOn: DocState = {
  label: "AI Governance Add-On",
  tone: "purple",
  link: "licensing",
};

/**
 * Every manifest value, keyed exactly as the manifest spells it. `early_access`
 * is the same entry as `early access`, so either spelling renders the same
 * pill.
 */
export const DOC_STATES = {
  alpha,
  experimental,
  "early access": earlyAccess,
  early_access: earlyAccess,
  beta,
  deprecated,
  enterprise,
  premium,
  "ai governance add-on": aiGovernanceAddOn,
} as const satisfies Record<string, DocState>;

export type DocStateId = keyof typeof DOC_STATES;

/** The manifest values, in the map's order, for a `z.enum` and for error messages. */
export const DOC_STATE_IDS = Object.keys(DOC_STATES) as [DocStateId, ...DocStateId[]];

/** The corpus route (no leading slash) each link target points at. */
export const DOC_STATE_ROUTES: Record<DocStateLink, string> = {
  "feature-stages": "install/releases/feature-stages",
  licensing: "admin/licensing",
};

export function isDocState(value: unknown): value is DocStateId {
  return typeof value === "string" && Object.hasOwn(DOC_STATES, value);
}
