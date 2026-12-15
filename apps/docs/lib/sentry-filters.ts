import type { ErrorEvent } from "@sentry/nextjs";

// Third-party tags on coder.com/docs throw errors of their own; keep only this build's chunks.
const allowUrls: RegExp[] = [/\/_next\/static\//];

// Kept in sync with coder/coder.com's src/utils/sentryNoiseFilters.ts. px.ads.linkedin.com stays
// reported: Marketing uses the LinkedIn Insight Tag as a conversion tracker on every page.
const blockedTrackerHosts: RegExp[] = [
  /js\.zi-scripts\.com/,
  /ad\.doubleclick\.net/,
  /pagead2\.googlesyndication\.com/,
  /www\.googletagmanager\.com/,
  /app\.revenuehero\.io/,
  /a\.usbrowserspeed\.com/,
];

const trackerHostPattern = blockedTrackerHosts.map((host) => host.source).join("|");

// Outside errors that pass allowUrls, by being stackless or by passing through one of our chunks.
const ignoreErrors: RegExp[] = [
  // Tracker requests that an ad blocker or network filter blocked. The SDK appends the host, so
  // only these hosts match.
  new RegExp(
    `^TypeError: (Failed to fetch|Load failed|NetworkError when attempting to fetch resource\\.) \\((${trackerHostPattern})\\)$`,
  ),
  /Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+$/,
  /^NotAllowedError: Write permission denied\.$/,
  /^Error: Invalid call to runtime\.sendMessage\(\)\. Tab not found\.$/,
  // Native Android apps' JavaScript bridges (addJavascriptInterface) throwing inside their WebView.
  /^Error: Error invoking \w+: Java bridge method invocation error$/,
  // Crypto wallet extensions (MetaMask etc.) rejecting their own promises with a bare string.
  /^Non-Error promise rejection captured with value: user rejected the request\.?$/i,
  // Chromium's LevelDB storage (used by extensions and embedding browsers) failing to create a
  // file on a full disk or a locked profile. This build doesn't use IndexedDB.
  /^Non-Error promise rejection captured with value: IO error: .*\.ldb: Unable to create writable file\b/,
  // A host app or browser evaluating its own snippet; the only frame is <anonymous>:1:1.
  /^ReferenceError: LIDNotifyId is not defined$/,
  // Browser features or extensions requesting Picture-in-Picture without a user gesture.
  /^NotAllowedError: The request is not triggered by a user activation\.$/,
  // Android in-app browsers (XBrowser family) injecting autofill/CSS scripts that call their own
  // missing bridge globals.
  /^ReferenceError: (?:sw|x)browser is not defined$/,
];

export const sentryEventFilters = { allowUrls, ignoreErrors };

// The Similarweb extension injects frame_ant/frame_ant.js, which wraps window.fetch and leaks the
// rejection of every request made through it, so Sentry reports a request that failed (often a
// tracker that an ad blocker refused) as unhandled. Its frames sit between the caller and our
// chunk's fetch instrumentation, the top frame, so allowUrls passes the event and denyUrls, which
// only checks the top frame, can't drop it (DOCS-ENGINE-1D). The SDK rewrites the extension's
// origin to app:///, so match the path.
const injectedFetchWrapperFrame = /\/frame_ant\//;

// Hosts whose failed requests stay reported even through the wrapper (see blockedTrackerHosts).
const alwaysReportedHosts = new Set(["px.ads.linkedin.com"]);

// A request with no response; the SDK appends the requested host.
const failedFetch =
  /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.) \(([^()\s]+)\)$/;

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

/**
 * Whether the event is a request to another host that failed through the injected fetch wrapper.
 * The wrapper sits on the stack of every fetch, so requests to the page's own host are still
 * reported: those can be ours, uncaught. So are requests to alwaysReportedHosts.
 */
export function isInjectedFetchWrapperFailure(event: ErrorEvent): boolean {
  const pageHost = hostOf(event.request?.url);
  if (!pageHost) return false;
  return (
    event.exception?.values?.some((exception) => {
      if (exception.type !== "TypeError" || exception.mechanism?.handled !== false) return false;
      const requestedHost = failedFetch.exec(exception.value ?? "")?.[1];
      if (!requestedHost || requestedHost === pageHost || alwaysReportedHosts.has(requestedHost)) {
        return false;
      }
      return (
        exception.stacktrace?.frames?.some(
          (frame) =>
            injectedFetchWrapperFrame.test(frame.filename ?? "") ||
            injectedFetchWrapperFrame.test(frame.abs_path ?? ""),
        ) ?? false
      );
    }) ?? false
  );
}
