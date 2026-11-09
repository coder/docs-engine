// Third-party tags on coder.com/docs throw errors of their own; keep only this build's chunks.
const allowUrls: RegExp[] = [/\/_next\/static\//];

// Outside errors that pass allowUrls, by being stackless or by passing through one of our chunks.
const ignoreErrors: RegExp[] = [
  /^TypeError: Failed to fetch \(js\.zi-scripts\.com\)$/,
  /Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+$/,
  /^NotAllowedError: Write permission denied\.$/,
  /^Error: Invalid call to runtime\.sendMessage\(\)\. Tab not found\.$/,
];

export const sentryEventFilters = { allowUrls, ignoreErrors };
