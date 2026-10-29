"use client";

import { ErrorPage } from "@coder/docs-ui";
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

// App Router error boundary. The body is shared with offlinedocs via
// @coder/docs-ui so the two copies cannot drift; Next catches the error before
// Sentry sees it, so it is reported here. Errors thrown by the root layout
// itself are `app/global-error.tsx`'s; the known trigger here (fumadocs Tabs'
// storage access when the browser blocks site data) throws inside the page
// tree, which this covers.
export default function DocsError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(props.error);
  }, [props.error]);
  return <ErrorPage {...props} />;
}
