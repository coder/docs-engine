import type { ErrorEvent } from "@sentry/nextjs";

// Third-party tags on coder.com/docs throw errors of their own; keep only this build's chunks.
const allowUrls: RegExp[] = [/\/_next\/static\//];

// Kept in sync with coder/coder.com's src/utils/sentryNoiseFilters.ts. px.ads.linkedin.com stays
// reported until Marketing confirms they don't need it.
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

// Chromium names the frames of evaluated code (eval, new Function, a host app's
// evaluateJavascript) <anonymous>, with a line and column. This build ships only bundled chunks
// and inline <head> scripts, whose frames carry a URL, so an error thrown in such a frame is
// someone else's script: an extension, an in-app browser, or a host app. allowUrls can't drop
// these, because the SDK skips <anonymous> frames when it picks the URL to check. Built-ins such
// as JSON.parse and new Promise are <anonymous> too but have no line, so errors they throw for
// this build's code are still reported.
export function thrownByEvaluatedScript(event: ErrorEvent): boolean {
  const exceptions = event.exception?.values ?? [];
  const frames = exceptions[exceptions.length - 1]?.stacktrace?.frames ?? [];
  const throwSite = frames[frames.length - 1];
  return throwSite?.filename === "<anonymous>" && throwSite.lineno !== undefined;
}
