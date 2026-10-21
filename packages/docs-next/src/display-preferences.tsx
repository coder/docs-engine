import { MOTION_PREFERENCE } from "@coder/docs-ui";
import type { ReactElement } from "react";

/** Stored under `storageKey`, mirrored onto `<html>` as `attribute`; absent means follow the system. */
export const DISPLAY_PREFERENCES = {
  contrast: {
    storageKey: "docs-contrast",
    attribute: "data-contrast",
    values: ["standard", "more"],
  },
  motion: MOTION_PREFERENCE,
} as const;

export type DisplayPreference = keyof typeof DISPLAY_PREFERENCES;
export type ContrastPreference = (typeof DISPLAY_PREFERENCES.contrast.values)[number];
export type MotionPreference = (typeof DISPLAY_PREFERENCES.motion.values)[number];

/** The next-themes key and the only values the theme layer accepts; anything else is cleared before it can reach `<html>`. */
export const THEME_PREFERENCE = {
  storageKey: "theme",
  values: ["system", "light", "dark"],
} as const;

/** JSON for embedding in inline script source, with the characters that could end the script or the string escaped. */
function toScriptLiteral(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

const scriptEntries = toScriptLiteral(
  Object.values(DISPLAY_PREFERENCES).map((p) => [p.storageKey, p.attribute, p.values]),
);

const themeEntry = toScriptLiteral([THEME_PREFERENCE.storageKey, THEME_PREFERENCE.values]);

/** Clears an unrecognised stored theme, then copies the stored preferences onto `<html>` before first paint; a storage error means follow the system. */
export const DISPLAY_PREFERENCES_SCRIPT = `(function(){var d=document.documentElement;var t=${themeEntry};try{var s=localStorage.getItem(t[0]);if(s!==null&&t[1].indexOf(s)<0)localStorage.removeItem(t[0])}catch(e){}${scriptEntries}.forEach(function(p){try{var v=localStorage.getItem(p[0]);if(p[2].indexOf(v)>=0)d.setAttribute(p[1],v)}catch(e){}})})()`;

/** The inline script above, for a root layout's `<head>`. */
export function DisplayPreferencesScript(): ReactElement {
  // oxlint-disable-next-line react/no-danger -- a fixed string built from the constants above
  return <script dangerouslySetInnerHTML={{ __html: DISPLAY_PREFERENCES_SCRIPT }} />;
}

/** A preference's choices as the panel offers them: "system" or one of its stored values. */
export type DisplayPreferenceChoice<K extends DisplayPreference> =
  | "system"
  | (typeof DISPLAY_PREFERENCES)[K]["values"][number];

function isStoredValue<K extends DisplayPreference>(
  key: K,
  value: string | null,
): value is (typeof DISPLAY_PREFERENCES)[K]["values"][number] {
  return (DISPLAY_PREFERENCES[key].values as readonly (string | null)[]).includes(value);
}

/** The choice currently applied to `<html>`, which the head script copied from storage. */
export function readDisplayPreference<K extends DisplayPreference>(
  key: K,
): DisplayPreferenceChoice<K> {
  const value = document.documentElement.getAttribute(DISPLAY_PREFERENCES[key].attribute);
  return isStoredValue(key, value) ? value : "system";
}

/** Applies a choice to `<html>` at once and stores it; storage errors only lose persistence. */
export function writeDisplayPreference<K extends DisplayPreference>(
  key: K,
  choice: DisplayPreferenceChoice<K>,
): void {
  const { attribute, storageKey } = DISPLAY_PREFERENCES[key];
  const root = document.documentElement;
  if (choice === "system") root.removeAttribute(attribute);
  else root.setAttribute(attribute, choice);
  try {
    if (choice === "system") localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choice);
  } catch {}
}
