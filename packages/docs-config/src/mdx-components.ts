/** Names of the components the docs UI adds to the MDX component map, as written in source. */
export const MDX_COMPONENT_NAMES = [
  "Callout",
  "Accordions",
  "Accordion",
  "Tabs",
  "Tab",
  "OSTab",
  "Premium",
  "PremiumCallout",
  "PremiumNote",
  "Experimental",
  "ExperimentalNote",
  "Var",
  "ReleasesTable",
  "Cards",
  "Card",
  "children",
  "Children",
] as const;

export type MdxComponentName = (typeof MDX_COMPONENT_NAMES)[number];
