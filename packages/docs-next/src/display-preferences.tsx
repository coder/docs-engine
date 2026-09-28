import type { ReactElement } from "react";

/** Stored under `storageKey`, mirrored onto `<html>` as `attribute`; absent means follow the system. */
export const DISPLAY_PREFERENCES = {
  contrast: {
    storageKey: "docs-contrast",
    attribute: "data-contrast",
    values: ["standard", "more"],
  },
  motion: {
    storageKey: "docs-motion",
    attribute: "data-motion",
    values: ["full", "reduced"],
  },
} as const;

export type DisplayPreference = keyof typeof DISPLAY_PREFERENCES;
export type ContrastPreference = (typeof DISPLAY_PREFERENCES.contrast.values)[number];
export type MotionPreference = (typeof DISPLAY_PREFERENCES.motion.values)[number];

const scriptEntries = JSON.stringify(
  Object.values(DISPLAY_PREFERENCES).map((p) => [p.storageKey, p.attribute, p.values]),
);

/** Copies the stored preferences onto `<html>` before first paint; a storage error means follow the system. */
export const DISPLAY_PREFERENCES_SCRIPT = `(function(){var d=document.documentElement;${scriptEntries}.forEach(function(p){try{var v=localStorage.getItem(p[0]);if(p[2].indexOf(v)>=0)d.setAttribute(p[1],v)}catch(e){}})})()`;

/** The inline script above, for a root layout's `<head>`. */
export function DisplayPreferencesScript(): ReactElement {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed string built from the constants above
  return <script dangerouslySetInnerHTML={{ __html: DISPLAY_PREFERENCES_SCRIPT }} />;
}

/** Whether motion should be treated as reduced right now: a stored preference wins, else the system setting. */
export function prefersReducedMotion(): boolean {
  const stored = document.documentElement.getAttribute(DISPLAY_PREFERENCES.motion.attribute);
  if (stored === "reduced") return true;
  if (stored === "full") return false;
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}
