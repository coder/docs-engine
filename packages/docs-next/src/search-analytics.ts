import type { SearchResult } from "fumadocs-core/search/client";
import { useCallback, useEffect, useRef } from "react";

declare global {
  interface Window {
    HockeyStack?: { goal?: unknown };
    Osano?: { cm?: { getConsent?: () => unknown } };
  }
}

export const SEARCH_GOAL_DELAY_MS = 1000;
const MAX_TERM_LENGTH = 100;
const SECRET_SHAPED = /[A-Za-z0-9_\-.+/=]{20,}/;
const EMAIL_SHAPED = /\S+@\S+\.\S+/;

/** The trimmed term when it is safe to send to HockeyStack, else null. */
export function searchGoalTerm(search: string): string | null {
  const term = search.trim();
  if (!term || term.length > MAX_TERM_LENGTH) return null;
  if (SECRET_SHAPED.test(term) || EMAIL_SHAPED.test(term)) return null;
  return term;
}

// The Osano API shape is only what the consent bootstrap in docs-config already reads.
function analyticsAccepted(): boolean {
  const consent: unknown = window.Osano?.cm?.getConsent?.();
  return (
    typeof consent === "object" &&
    consent !== null &&
    "ANALYTICS" in consent &&
    consent.ANALYTICS === "ACCEPT"
  );
}

function sendGoal(term: string): void {
  try {
    if (!analyticsAccepted()) return;
    const goal = window.HockeyStack?.goal;
    if (typeof goal !== "function") return;
    goal.call(window.HockeyStack, "Docs Search", { search_term: term });
  } catch {
    // A tag that changed shape must not break the dialog.
  }
}

/**
 * Sends the HockeyStack `Docs Search` goal once per search that is open, has
 * results for the current term and passes `searchGoalTerm`, when typing has
 * paused for `SEARCH_GOAL_DELAY_MS` or at once through the returned callback.
 */
export function useSearchGoal(search: string, open: boolean, data: SearchResult | undefined) {
  const sent = useRef("");
  const settled = open && data?.query === search && data.items.length > 0;
  const term = settled ? searchGoalTerm(search) : null;
  const send = useCallback(() => {
    if (term === null || term === sent.current) return;
    sent.current = term;
    sendGoal(term);
  }, [term]);
  useEffect(() => {
    if (!open || !search.trim()) sent.current = "";
    if (term === null) return;
    const timer = setTimeout(send, SEARCH_GOAL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [open, search, term, send]);
  return send;
}
