/** The reader's stored motion choice, mirrored onto `<html>` as `attribute`; absent means follow the system. */
export const MOTION_PREFERENCE = {
  storageKey: "docs-motion",
  attribute: "data-motion",
  values: ["full", "reduced"],
} as const;

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

/** Whether motion should be treated as reduced right now: a stored preference wins, else the system setting. */
export function prefersReducedMotion(): boolean {
  const stored = document.documentElement.getAttribute(MOTION_PREFERENCE.attribute);
  if (stored === "reduced") return true;
  if (stored === "full") return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** Calls `listener` whenever the stored choice or the system setting may have changed; returns the unsubscribe. */
export function onMotionPreferenceChange(listener: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", listener);
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributeFilter: [MOTION_PREFERENCE.attribute] });
  return () => {
    query.removeEventListener("change", listener);
    observer.disconnect();
  };
}
