"use client";

import type { ReactElement } from "react";
import { prefersReducedMotion } from "./motion-preference.js";
import { useVersionsDocument } from "./versions-document-client.js";

/** The page-actions button that takes the reader to the feedback row; renders only while feedback is enabled. */
export function FeedbackButton({
  versionsUrl,
  fetchImpl,
}: {
  versionsUrl: string;
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
}): ReactElement | null {
  const state = useVersionsDocument(versionsUrl, { fetchImpl });
  if (state.status !== "ready" || state.document.feedback?.enabled !== true) return null;
  return (
    <button
      type="button"
      onClick={() => {
        const row = document.getElementById("docs-feedback");
        if (row === null) return;
        row.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
        });
        row.focus({ preventScroll: true });
      }}
      className="inline-flex min-h-8 min-w-8 items-center justify-center gap-1.5 rounded-md border border-fd-border px-3 text-sm font-medium text-fd-foreground hover:bg-fd-accent contrast-more:border-fd-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring pointer-coarse:min-h-11 pointer-coarse:min-w-11"
    >
      Feedback
    </button>
  );
}
