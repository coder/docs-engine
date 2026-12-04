/**
 * coder.com's consent manager (Osano) and Google Tag Manager, as the public
 * docs load them when `DOCS_ANALYTICS` is on, and the Content Security Policy
 * that has to allow them. Shared by the docs app, which renders the tags, and
 * the router, which serves archived versions with the matching header.
 */

/** coder.com's Osano configuration; the same script coder.com's own pages load. */
export const OSANO_SCRIPT_URL =
  "https://cmp.osano.com/169v1SUOmadVfAN6F/8d6c8df8-c66d-4a59-8177-bfeb7e03626a/osano.js";

export const GTM_CONTAINER_ID = "GTM-NLLNT3K";
export const GTM_SCRIPT_URL = `https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}`;

/** `DOCS_ANALYTICS=1` (or `true`) turns the tags on; anything else, or unset, leaves them off. */
export function analyticsEnabled(env: Record<string, string | undefined>): boolean {
  const value = env.DOCS_ANALYTICS?.trim().toLowerCase();
  return value === "1" || value === "true";
}

/**
 * Every origin a page with the tags on runs script from: Osano and GTM, which
 * the page loads, and the vendors GTM-NLLNT3K's tags inject once a reader
 * accepts, as measured on coder.com. The policy has no `default-src`, so the
 * tags' beacons (`connect-src`, `img-src`) need no entry.
 *
 * The list is a measurement of one GTM container at one point in time, so it
 * drifts as Marketing adds or removes tags in GTM-NLLNT3K. To re-derive it,
 * build the docs with `DOCS_ANALYTICS=1`, serve the export with this policy,
 * and drive it with a headless browser that accepts consent and logs every
 * request and CSP violation: the refused origins are the ones to add. Dropping
 * an origin needs the same capture to show nothing requests it.
 *
 * jsDelivr is a public CDN for any npm package or GitHub file, so it is named
 * only by the one package directory its tag loads, which CSP matches as a
 * prefix. That tag is HockeyStack's: measured on 2026-09-29 on coder.com's
 * home, docs, pricing, and blog pages after accepting consent, it loads
 * `hockeystack.min.js` and `hockeystack-6sense.min.js` from
 * `/npm/hockeystack@latest/`, with no redirect. It asks for `@latest`, so the
 * entry cannot pin a version. Re-measure it if Marketing changes that tag or
 * its version, or adds another tag that loads from jsDelivr.
 */
export const ANALYTICS_SCRIPT_ORIGINS: readonly string[] = [
  "https://cmp.osano.com",
  "https://www.googletagmanager.com",
  "https://googleads.g.doubleclick.net",
  "https://js.hs-scripts.com",
  "https://js.hs-analytics.net",
  "https://js.hs-banner.com",
  "https://js.hsadspixel.net",
  "https://js.zi-scripts.com",
  "https://snap.licdn.com",
  "https://tracking-api.g2.com",
  "https://cdn-app.pathfactory.com",
  "https://cdn.drda.io",
  "https://cdn.dreamdata.cloud",
  "https://bzrcdn.openai.com",
  "https://static.reo.dev",
  "https://cdn.jsdelivr.net/npm/hockeystack@latest/",
  "https://j.6sc.co",
  "https://cdn.cr-relay.com",
  "https://static.hotjar.com",
  // Hotjar's surveys (survey-v2.*.js), measured on coder.com/docs on 2026-11-30.
  "https://script.hj.contentsquare.net",
  // Reo's third-party tracking: the Sitelytics pixel and the Sovrn pixel it loads, measured on coder.com/docs on 2026-12-04.
  "https://cdn.sitelytics.tech",
  "https://pxdrop.lijit.com",
];

/**
 * The tags also run script from `blob:` addresses, measured on coder.com/docs
 * on 2026-11-30: Osano starts its classification workers from `blob:` URLs
 * (the policy names no `worker-src`, so workers fall back to `script-src`),
 * and ZoomInfo's `zi-tag.js` writes its session code to a `blob:` script.
 * Only a script already running on the page can make a `blob:` address, and
 * `'unsafe-inline'` already lets any inline script run, so this adds nothing
 * an injected script could not already do. Revisit it if `'unsafe-inline'`
 * gives way to hashes (ARCHITECTURE.md, "Hardening path").
 */
export const ANALYTICS_SCRIPT_SCHEMES: readonly string[] = ["blob:"];

const BASE_SCRIPT_SRC = ["'self'", "'unsafe-inline'"];
const OTHER_DIRECTIVES = [
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
];

/** The public docs policy for a deployment with the tags on or off. */
export function docsContentSecurityPolicy({ analytics }: { analytics: boolean }): string {
  const scriptSrc = analytics
    ? [...BASE_SCRIPT_SRC, ...ANALYTICS_SCRIPT_ORIGINS, ...ANALYTICS_SCRIPT_SCHEMES]
    : BASE_SCRIPT_SRC;
  return [`script-src ${scriptSrc.join(" ")}`, ...OTHER_DIRECTIVES].join("; ");
}

/** The reviewed policy every deployment ships while the tags are off. */
export const DOCS_CONTENT_SECURITY_POLICY =
  "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";

/** The Consent Mode storage types each Osano category withdraws. */
const ANALYTICS_DENIED = { analytics_storage: "denied" };
const MARKETING_DENIED = {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
};
const ALL_DENIED = { ...ANALYTICS_DENIED, ...MARKETING_DENIED };

/**
 * The inline script that runs first on every page with the tags on. It sets
 * coder.com's Consent Mode defaults, then queues listeners on Osano (which
 * loads after it) that add GTM only once Osano reports marketing consent: the
 * container's non-Google tags ignore Consent Mode, so analytics consent alone
 * never loads it.
 *
 * Once GTM has loaded, withdrawing marketing denies Consent Mode and reloads,
 * since injected tags cannot be unloaded; withdrawing only analytics keeps GTM
 * and denies analytics storage.
 */
export function consentBootstrapScript(): string {
  const defaults = {
    ad_storage: "denied",
    analytics_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    personalization_storage: "denied",
    functionality_storage: "granted",
    security_storage: "granted",
    wait_for_update: 500,
  };
  return [
    "window.dataLayer=window.dataLayer||[];",
    "function gtag(){dataLayer.push(arguments);}",
    "window.gtag=gtag;",
    `gtag("consent","default",${JSON.stringify(defaults)});`,
    'gtag("set","ads_data_redaction",true);',
    "(function(w,d){",
    "var loaded=false,analytics=false;",
    "function load(){",
    "var c=w.Osano.cm&&w.Osano.cm.getConsent&&w.Osano.cm.getConsent();",
    "if(!c)return;",
    'var a=c.ANALYTICS==="ACCEPT",m=c.MARKETING==="ACCEPT";',
    "if(loaded){",
    "if(!m){",
    `gtag("consent","update",a?${JSON.stringify(MARKETING_DENIED)}:${JSON.stringify(ALL_DENIED)});`,
    "loaded=false;",
    "w.location.reload();",
    "return;",
    "}",
    `if(analytics&&!a)gtag("consent","update",${JSON.stringify(ANALYTICS_DENIED)});`,
    "analytics=a;",
    "return;",
    "}",
    "if(!m)return;",
    "loaded=true;analytics=a;",
    'w.dataLayer.push({"gtm.start":new Date().getTime(),event:"gtm.js"});',
    'var s=d.createElement("script");',
    "s.async=true;",
    `s.src=${JSON.stringify(GTM_SCRIPT_URL)};`,
    "d.head.appendChild(s);",
    "}",
    "w.Osano=w.Osano||function(){w.Osano.data.push(arguments);};",
    "w.Osano.data=w.Osano.data||[];",
    'w.Osano("onInitialized",load);',
    'w.Osano("onConsentSaved",load);',
    "})(window,document);",
  ].join("");
}
