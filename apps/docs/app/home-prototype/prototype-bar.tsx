"use client";

import { useEffect, useState } from "react";

type Tracking = "site" | "docs";

const OPTIONS: { value: Tracking; label: string }[] = [
  { value: "site", label: "coder.com" },
  { value: "docs", label: "Docs today" },
];

/**
 * The prototype's toolbar: which heading tracking to show, where the content
 * came from, and any problems the home file has. The tracking choice is a data
 * attribute on <html>, so it works in a static export; `?tracking=docs` opens
 * the page with it set, for screenshots and links.
 */
export function PrototypeBar({ from, issues }: { from: "corpus" | "fixture"; issues: string[] }) {
  const [tracking, setTracking] = useState<Tracking>("site");

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("tracking");
    if (requested === "docs" || requested === "site") setTracking(requested);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.mkTracking = tracking;
    return () => {
      delete document.documentElement.dataset.mkTracking;
    };
  }, [tracking]);

  return (
    <aside className="mk-proto-bar" aria-label="Prototype controls">
      <span className="mk-proto-badge">Prototype</span>
      <fieldset className="mk-proto-group">
        <legend>Heading tracking</legend>
        {OPTIONS.map((option) => (
          <label key={option.value} className="mk-proto-option">
            <input
              type="radio"
              name="mk-tracking"
              value={option.value}
              checked={tracking === option.value}
              onChange={() => setTracking(option.value)}
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      <span className="mk-proto-source">
        Content: {from === "corpus" ? "docs/home.json" : "fixture"}
      </span>
      {issues.length > 0 ? (
        <details className="mk-proto-issues">
          <summary>
            {issues.length} {issues.length === 1 ? "issue" : "issues"}
          </summary>
          <ul>
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </aside>
  );
}
