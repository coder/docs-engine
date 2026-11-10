// Third-party tags on coder.com/docs throw errors of their own; keep only this build's chunks.
const allowUrls: RegExp[] = [/\/_next\/static\//];

// Outside errors that pass allowUrls, by being stackless or by passing through one of our chunks.
const ignoreErrors: RegExp[] = [
  // Tracker requests that an ad blocker or network filter blocked. The SDK appends the host, so
  // only these hosts match. Same list as coder.com's filters; px.ads.linkedin.com stays reported
  // until Marketing confirms they don't need it.
  /^TypeError: (Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.) \((js\.zi-scripts\.com|ad\.doubleclick\.net|pagead2\.googlesyndication\.com|www\.googletagmanager\.com|app\.revenuehero\.io|a\.usbrowserspeed\.com)\)$/,
  /Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+$/,
  /^NotAllowedError: Write permission denied\.$/,
  /^Error: Invalid call to runtime\.sendMessage\(\)\. Tab not found\.$/,
];

export const sentryEventFilters = { allowUrls, ignoreErrors };
