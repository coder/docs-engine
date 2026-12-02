import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import {
  ANALYTICS_SCRIPT_ORIGINS,
  ANALYTICS_SCRIPT_SCHEMES,
  DOCS_CONTENT_SECURITY_POLICY,
  GTM_SCRIPT_URL,
  OSANO_SCRIPT_URL,
  analyticsEnabled,
  consentBootstrapScript,
  docsContentSecurityPolicy,
} from "./analytics.js";

test("analyticsEnabled is on only for DOCS_ANALYTICS=1 or true", () => {
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "1" }), true);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "true" }), true);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: " TRUE " }), true);
});

test("analyticsEnabled is off when unset, empty, or anything else", () => {
  assert.equal(analyticsEnabled({}), false);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "" }), false);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "0" }), false);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "false" }), false);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "yes" }), false);
  assert.equal(analyticsEnabled({ DOCS_ANALYTICS: "11" }), false);
});

test("the policy without analytics is the reviewed one, unchanged", () => {
  assert.equal(
    DOCS_CONTENT_SECURITY_POLICY,
    "script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
  );
  assert.equal(docsContentSecurityPolicy({ analytics: false }), DOCS_CONTENT_SECURITY_POLICY);
});

test("the analytics policy widens script-src only", () => {
  const policy = docsContentSecurityPolicy({ analytics: true });
  const directives = Object.fromEntries(
    policy.split(";").map((part) => {
      const [name, ...tokens] = part.trim().split(/\s+/);
      return [name, tokens];
    }),
  );
  assert.deepEqual(directives["script-src"], [
    "'self'",
    "'unsafe-inline'",
    ...ANALYTICS_SCRIPT_ORIGINS,
    "blob:",
  ]);
  assert.deepEqual(directives["object-src"], ["'none'"]);
  assert.deepEqual(directives["base-uri"], ["'self'"]);
  assert.deepEqual(directives["form-action"], ["'self'"]);
  assert.deepEqual(directives["frame-ancestors"], ["'self'"]);
  assert.equal(Object.keys(directives).length, 5);
});

test("blob: is allowed only while 'unsafe-inline' is", () => {
  const scriptSrc = (docsContentSecurityPolicy({ analytics: true }).split(";")[0] ?? "").split(
    /\s+/,
  );
  if (scriptSrc.includes("blob:")) assert.ok(scriptSrc.includes("'unsafe-inline'"));
});

const JSDELIVR_HOCKEYSTACK = "https://cdn.jsdelivr.net/npm/hockeystack@latest/";

test("the analytics origins cover the two scripts the docs load and are plain https origins", () => {
  for (const url of [OSANO_SCRIPT_URL, GTM_SCRIPT_URL]) {
    assert.ok(ANALYTICS_SCRIPT_ORIGINS.includes(new URL(url).origin), url);
  }
  for (const source of ANALYTICS_SCRIPT_ORIGINS) {
    assert.match(source, /^https:\/\//);
    if (source === JSDELIVR_HOCKEYSTACK) continue;
    assert.equal(new URL(source).origin, source);
  }
  assert.equal(new Set(ANALYTICS_SCRIPT_ORIGINS).size, ANALYTICS_SCRIPT_ORIGINS.length);
});

test("blob: scripts are allowed only with the tags on, and no other scheme is", () => {
  assert.deepEqual(ANALYTICS_SCRIPT_SCHEMES, ["blob:"]);
  const scriptSrc = (policy: string) => (policy.split(";")[0] ?? "").split(/\s+/).slice(1);
  assert.ok(scriptSrc(docsContentSecurityPolicy({ analytics: true })).includes("blob:"));
  assert.ok(!scriptSrc(docsContentSecurityPolicy({ analytics: false })).includes("blob:"));
  for (const source of scriptSrc(docsContentSecurityPolicy({ analytics: true }))) {
    assert.ok(
      source.startsWith("'") || source.startsWith("https://") || source === "blob:",
      `${source} is neither a keyword, an https source nor blob:`,
    );
  }
});

test("jsDelivr is allowed only for the HockeyStack package directory its tag loads", () => {
  const scriptSrc = (docsContentSecurityPolicy({ analytics: true }).split(";")[0] ?? "").split(
    /\s+/,
  );
  const jsdelivr = scriptSrc
    .filter((source) => source.startsWith("https:"))
    .map((source) => new URL(source))
    .filter((url) => url.host === "cdn.jsdelivr.net")
    .map((url) => url.pathname);
  assert.deepEqual(jsdelivr, [new URL(JSDELIVR_HOCKEYSTACK).pathname]);
  assert.ok(JSDELIVR_HOCKEYSTACK.endsWith("/"), "a trailing slash makes CSP match it as a prefix");
});

type Consent = Record<string, "ACCEPT" | "DENY">;

/** Runs the bootstrap in a sandbox with a fake document, then plays Osano's part. */
function runBootstrap() {
  const appended: { src: string; async: boolean }[] = [];
  const document = {
    createElement: (tag: string) => {
      assert.equal(tag, "script");
      return { src: "", async: false };
    },
    head: { appendChild: (node: { src: string; async: boolean }) => appended.push(node) },
  };
  const reloads: number[] = [];
  const location = { reload: () => reloads.push(1) };
  const window: Record<string, unknown> = { document, Date, location };
  window.window = window;
  vm.runInContext(consentBootstrapScript(), vm.createContext(window));
  const osano = window.Osano as { data: IArguments[] };
  const listeners = new Map<string, ((consent?: Consent) => void)[]>();
  // What osano.js does on load: replays the queue as event listeners.
  function initOsano(consent: Consent) {
    for (const entry of Array.from(osano.data)) {
      const [name, callback] = Array.from(entry) as [string, (c?: Consent) => void];
      const list = listeners.get(name) ?? [];
      list.push(callback);
      listeners.set(name, list);
    }
    let current = consent;
    (window.Osano as unknown as { cm: unknown }).cm = { getConsent: () => current };
    return {
      emit(name: string, next?: Consent) {
        if (next) current = next;
        for (const callback of listeners.get(name) ?? []) callback(current);
      },
    };
  }
  return { window, appended, reloads, initOsano };
}

const DENIED: Consent = { ESSENTIAL: "ACCEPT", ANALYTICS: "DENY", MARKETING: "DENY" };
const ACCEPTED: Consent = { ESSENTIAL: "ACCEPT", ANALYTICS: "ACCEPT", MARKETING: "ACCEPT" };

test("the bootstrap sets coder.com's consent defaults before anything else", () => {
  const { window, appended } = runBootstrap();
  // Round-tripped through JSON: the entries belong to the sandbox's realm.
  const dataLayer = JSON.parse(
    JSON.stringify((window.dataLayer as IArguments[]).map((entry) => Array.from(entry))),
  );
  assert.deepEqual(dataLayer, [
    [
      "consent",
      "default",
      {
        ad_storage: "denied",
        analytics_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
        personalization_storage: "denied",
        functionality_storage: "granted",
        security_storage: "granted",
        wait_for_update: 500,
      },
    ],
    ["set", "ads_data_redaction", true],
  ]);
  assert.equal(typeof window.gtag, "function");
  assert.deepEqual(appended, [], "nothing loads before Osano reports consent");
});

test("the bootstrap queues its listeners for Osano, which loads after it", () => {
  const { window } = runBootstrap();
  const queued = (window.Osano as { data: IArguments[] }).data.map((entry) => Array.from(entry)[0]);
  assert.deepEqual([...queued], ["onInitialized", "onConsentSaved"]);
});

test("GTM stays unloaded while consent is denied", () => {
  const { appended, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", DENIED);
  assert.deepEqual(appended, []);
});

test("GTM loads once, after the reader accepts", () => {
  const { window, appended, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", ACCEPTED);
  osano.emit("onConsentSaved", ACCEPTED);
  assert.deepEqual(appended, [{ src: GTM_SCRIPT_URL, async: true }]);
  const start = (window.dataLayer as unknown[]).at(-1) as Record<string, unknown>;
  assert.equal(start.event, "gtm.js");
  assert.equal(typeof start["gtm.start"], "number");
});

test("GTM loads on arrival for a reader who accepted earlier", () => {
  const { appended, initOsano } = runBootstrap();
  initOsano(ACCEPTED).emit("onInitialized");
  assert.deepEqual(appended, [{ src: GTM_SCRIPT_URL, async: true }]);
});

test("only marketing consent loads GTM, since its non-Google tags ignore Consent Mode", () => {
  const marketing = runBootstrap();
  marketing.initOsano({ ANALYTICS: "DENY", MARKETING: "ACCEPT" }).emit("onInitialized");
  assert.equal(marketing.appended.length, 1);
  const analyticsOnly = runBootstrap();
  const osano = analyticsOnly.initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", { ANALYTICS: "ACCEPT", MARKETING: "DENY" });
  assert.deepEqual(analyticsOnly.appended, [], "analytics alone never loads GTM");
  assert.equal(analyticsOnly.reloads.length, 0);
});

/** The Consent Mode updates the bootstrap has pushed, as plain objects. */
function consentUpdates(window: Record<string, unknown>) {
  const entries = (window.dataLayer as unknown[]).filter(
    (entry) =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry) && "length" in entry,
  ) as IArguments[];
  return JSON.parse(
    JSON.stringify(
      entries
        .map((entry) => Array.from(entry))
        .filter(([kind, action]) => kind === "consent" && action === "update"),
    ),
  ).map((entry: unknown[]) => entry[2]);
}

const ALL_DENIED_UPDATE = {
  analytics_storage: "denied",
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
};

test("withdrawing both consents after GTM loaded denies Consent Mode, then reloads once", () => {
  const { window, appended, reloads, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", ACCEPTED);
  assert.equal(appended.length, 1);
  assert.deepEqual(consentUpdates(window), []);
  osano.emit("onConsentSaved", DENIED);
  assert.deepEqual(consentUpdates(window), [ALL_DENIED_UPDATE]);
  assert.equal(reloads.length, 1);
  osano.emit("onConsentSaved", DENIED);
  assert.equal(reloads.length, 1, "a second save before the reload lands does not reload again");
  assert.equal(appended.length, 1);
});

test("a returning reader who withdraws both consents gets the same update and reload", () => {
  const { window, reloads, initOsano } = runBootstrap();
  const osano = initOsano(ACCEPTED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", DENIED);
  assert.deepEqual(consentUpdates(window), [ALL_DENIED_UPDATE]);
  assert.equal(reloads.length, 1);
});

test("withdrawing analytics while marketing stays keeps GTM, denies analytics storage, and does not reload", () => {
  const { window, appended, reloads, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", ACCEPTED);
  osano.emit("onConsentSaved", { ANALYTICS: "DENY", MARKETING: "ACCEPT" });
  assert.deepEqual(consentUpdates(window), [{ analytics_storage: "denied" }]);
  assert.equal(reloads.length, 0);
  assert.equal(appended.length, 1);
});

test("withdrawing marketing after GTM loaded denies ad storage and reloads, even with analytics kept", () => {
  const { window, reloads, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", ACCEPTED);
  osano.emit("onConsentSaved", { ANALYTICS: "ACCEPT", MARKETING: "DENY" });
  assert.deepEqual(consentUpdates(window), [
    { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied" },
  ]);
  assert.equal(reloads.length, 1);
});

test("withdrawing the second consent after the first reloads", () => {
  const { window, reloads, initOsano } = runBootstrap();
  const osano = initOsano(ACCEPTED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", { ANALYTICS: "DENY", MARKETING: "ACCEPT" });
  assert.equal(reloads.length, 0);
  osano.emit("onConsentSaved", DENIED);
  assert.equal(reloads.length, 1);
  assert.deepEqual(consentUpdates(window), [{ analytics_storage: "denied" }, ALL_DENIED_UPDATE]);
});

test("a reader who denies from the start is never reloaded", () => {
  const { window, reloads, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", DENIED);
  osano.emit("onConsentSaved", DENIED);
  assert.equal(reloads.length, 0);
  assert.deepEqual(consentUpdates(window), []);
});

test("a returning reader who denied earlier is never reloaded", () => {
  const { window, reloads, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  assert.equal(reloads.length, 0);
  assert.deepEqual(consentUpdates(window), []);
});

test("accepting never reloads", () => {
  const { reloads, initOsano } = runBootstrap();
  const osano = initOsano(DENIED);
  osano.emit("onInitialized");
  osano.emit("onConsentSaved", ACCEPTED);
  osano.emit("onConsentSaved", ACCEPTED);
  assert.equal(reloads.length, 0);
});

test("the bootstrap leaves an existing Osano queue and dataLayer in place", () => {
  const { window } = runBootstrap();
  vm.runInContext(consentBootstrapScript(), window);
  assert.equal((window.Osano as { data: unknown[] }).data.length, 4);
  assert.equal((window.dataLayer as unknown[]).length, 4);
});
