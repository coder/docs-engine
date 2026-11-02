"use client";

import { ErrorPage } from "@coder/docs-ui";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import "./global.css";

// Replaces the root layout, so it brings its own <html>, <body>, and styles.
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <body>
        <title>Something went wrong</title>
        <ErrorPage error={error} reset={reset} />
      </body>
    </html>
  );
}
