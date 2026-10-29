import { browserTracingIntegration, captureRouterTransitionStart, init } from "@sentry/nextjs";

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
    // The span quota is shared across the org: skip tracker requests and resource timings.
    integrations: [
      browserTracingIntegration({
        shouldCreateSpanForRequest: (url) => {
          try {
            return new URL(url, window.location.origin).origin === window.location.origin;
          } catch {
            return false;
          }
        },
      }),
    ],
    ignoreSpans: [{ op: /^resource\./ }],
    // Third-party tags on coder.com/docs throw errors of their own; keep only this build's chunks.
    allowUrls: [/\/_next\/static\//],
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
