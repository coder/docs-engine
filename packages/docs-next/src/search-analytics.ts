import { useCallback, useEffect, useRef } from "react";

declare global {
  interface Window {
    HockeyStack?: { goal(name: string, properties: Record<string, string>): void };
  }
}

export const SEARCH_GOAL_DELAY_MS = 1000;

/**
 * Sends the HockeyStack `Docs Search` goal once per search: when typing has
 * paused for `SEARCH_GOAL_DELAY_MS`, or at once through the returned callback
 * when a result is selected, and never twice for the same trimmed term.
 */
export function useSearchGoal(search: string): () => void {
  const sent = useRef("");
  const send = useCallback(() => {
    const term = search.trim();
    if (!term || term === sent.current) return;
    sent.current = term;
    if (window.HockeyStack) window.HockeyStack.goal("Docs Search", { search_term: term });
  }, [search]);
  useEffect(() => {
    if (!search.trim()) {
      sent.current = "";
      return;
    }
    const timer = setTimeout(send, SEARCH_GOAL_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, send]);
  return send;
}
