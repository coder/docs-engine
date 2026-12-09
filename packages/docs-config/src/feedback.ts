import { envFlagOn } from "./env-flag.js";

/** `DOCS_FEEDBACK=1` (or `true`) puts the reader feedback row and its button on each page; anything else leaves a build fully without them. */
export function feedbackEnabled(env: Record<string, string | undefined>): boolean {
  return envFlagOn(env.DOCS_FEEDBACK);
}
