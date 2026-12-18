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

// The browser's spans, which count against the Spans quota the whole org shares (5 million a month).

// Segment files Next prefetches for each docs link in view (`__next._tree.txt`, `__next.$oc$slug.__PAGE__.txt`):
// over half of every span the docs sent in December 2026.
const nextPrefetch = /\/__next\.[^/]*\.txt$/;

/** `shouldCreateSpanForRequest`: only this site's own requests, and of those not Next's prefetches. */
export function tracesRequest(url: string, origin: string): boolean {
  let request: URL;
  try {
    request = new URL(url, origin);
  } catch {
    return false;
  }
  return request.origin === origin && !nextPrefetch.test(request.pathname);
}

// No spans for resource timings, nor for HEAD requests (`HEAD https://coder.com/docs/`), a quarter of the docs' spans
// in December 2026 and none of them a page or a fetch a reader waits on.
export const ignoreSpans = [{ op: /^resource\./ }, { op: "http.client", name: /^HEAD / }];
