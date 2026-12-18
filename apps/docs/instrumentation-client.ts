import { browserTracingIntegration, captureRouterTransitionStart, init } from "@sentry/nextjs";
import { ignoreSpans, sentryEventFilters, tracesRequest } from "@/lib/sentry-filters";

// Static export: only the browser runs Sentry. The DSN is set only by the publish build.
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

const isAutomatedBrowser = () =>
  navigator.webdriver === true || /HeadlessChrome/.test(navigator.userAgent);

if (dsn) {
  init({
    dsn,
    environment: process.env.NEXT_PUBLIC_DOCS_SITE ?? "production",
    release: process.env.NEXT_PUBLIC_SENTRY_RELEASE,
    initialScope: { tags: { "docs.version": process.env.NEXT_PUBLIC_DOCS_VERSION_ID } },
    tracesSampleRate: 0.1,
    // The span quota is shared across the org: skip tracker requests, Next prefetches, resource timings and HEAD
    // requests (lib/sentry-filters.ts).
    integrations: [
      browserTracingIntegration({
        shouldCreateSpanForRequest: (url) => tracesRequest(url, window.location.origin),
      }),
    ],
    ignoreSpans,
    ...sentryEventFilters,
    beforeSend: (event) => (isAutomatedBrowser() ? null : event),
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
  });
}

export const onRouterTransitionStart = captureRouterTransitionStart;
