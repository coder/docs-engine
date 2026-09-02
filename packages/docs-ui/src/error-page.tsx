"use client";

import { useEffect } from "react";

/**
 * The shared App Router error boundary body: a client-side render error (for
 * example a storage SecurityError when the browser blocks site data) lands here
 * with a retry path instead of a blank page. Each app's `app/error.tsx`
 * re-exports this so the two apps cannot drift.
 */
export function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col items-center justify-center gap-4 p-8 text-center">
      <h1 className="text-2xl font-semibold text-fd-foreground">Something went wrong</h1>
      <p className="text-sm text-fd-muted-foreground">
        This page failed to render. If your browser blocks site data (cookies and storage), some
        parts of the docs may not work; the content itself is unaffected.
      </p>
      <button
        type="button"
        onClick={reset}
        className="rounded-lg border border-fd-border bg-fd-secondary px-4 py-2 text-sm font-medium text-fd-secondary-foreground transition-colors hover:bg-fd-accent hover:text-fd-accent-foreground"
      >
        Try again
      </button>
    </main>
  );
}
