import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { isInjectedFetchWrapperFailure, sentryEventFilters } from "../lib/sentry-filters.ts";

// Node resolves the SDK's CommonJS server build, which shares the browser's event filter.
const { eventFiltersIntegration } = createRequire(import.meta.url)("@sentry/nextjs");
const filters = eventFiltersIntegration();
const client = { getOptions: () => sentryEventFilters };
const ourFrame = { filename: "app:///_next/static/chunks/2b4xhs5-xo4sk.js", in_app: true };

function exception(type, value, frames) {
  return { exception: { values: [{ type, value, stacktrace: frames && { frames } }] } };
}

function kept(event) {
  return filters.processEvent(event, {}, client) !== null;
}

test("drops the ZoomInfo tag's blocked fetch even with one of our frames on the stack", () => {
  const thirdParty = { filename: "app:///zi-tag.js", in_app: true };
  const event = exception("TypeError", "Failed to fetch (js.zi-scripts.com)", [
    thirdParty,
    ourFrame,
  ]);
  assert.equal(kept(event), false);
});

test("drops blocked tracker fetches through GTM and an extension's fetch wrapper", () => {
  const gtm = { filename: "app:///gtm.js", in_app: true };
  const wrapper = { filename: "app:///injectScriptAdjust.js", in_app: true };
  for (const value of [
    "Failed to fetch (ad.doubleclick.net)",
    "Failed to fetch (a.usbrowserspeed.com)",
    "Load failed (www.googletagmanager.com)",
    "NetworkError when attempting to fetch resource. (pagead2.googlesyndication.com)",
  ]) {
    assert.equal(kept(exception("TypeError", value, [gtm, wrapper, ourFrame])), false, value);
  }
});

test("keeps blocked fetches to hosts not on the tracker list", () => {
  for (const value of [
    "Failed to fetch (px.ads.linkedin.com)",
    "Failed to fetch (ad.doubleclick.net.example.com)",
  ]) {
    assert.equal(kept(exception("TypeError", value, [ourFrame])), true, value);
  }
});

test("drops the embedded-Chromium bridge rejection for any method name", () => {
  for (const method of ["update", "simulateEvent"]) {
    const value = `Non-Error promise rejection captured with value: Object Not Found Matching Id:5, MethodName:${method}, ParamCount:4`;
    assert.equal(kept(exception("UnhandledRejection", value)), false, method);
  }
});

test("drops a clipboard write the browser refused", () => {
  assert.equal(kept(exception("Error", "NotAllowedError: Write permission denied.")), false);
});

test("drops a browser extension's message to a closed tab", () => {
  const value = "Invalid call to runtime.sendMessage(). Tab not found.";
  assert.equal(kept(exception("Error", value)), false);
});

test("drops a native Android app's JavaScript bridge error for any method name", () => {
  // The host app's script is <anonymous>, so allowUrls sees only our chunk's timer wrapper.
  const injected = { filename: "<anonymous>", function: "execute_auto_fill", in_app: true };
  for (const method of ["isAllowAutoFillOnDomain", "jsReceiveMessages"]) {
    const value = `Error invoking ${method}: Java bridge method invocation error`;
    assert.equal(kept(exception("Error", value, [ourFrame, injected])), false, method);
  }
});

test("drops a crypto wallet extension's stackless user-rejected promise", () => {
  // MetaMask rejects with a bare string (EIP-1193 code 4001), so there's no stack for allowUrls.
  for (const value of ["user rejected the request", "User rejected the request."]) {
    const message = `Non-Error promise rejection captured with value: ${value}`;
    assert.equal(kept(exception("UnhandledRejection", message)), false, value);
  }
});

test("keeps other rejections that mention a rejected request", () => {
  const message =
    "Non-Error promise rejection captured with value: user rejected the request: retry";
  assert.equal(kept(exception("UnhandledRejection", message)), true);
  assert.equal(kept(exception("Error", "User rejected the request", [ourFrame])), true);
});

test("drops Chromium's stackless LevelDB write failure for any file", () => {
  for (const file of ["032549.ldb", "000123.ldb"]) {
    const message = `Non-Error promise rejection captured with value: IO error: /profile/IndexedDB/example.indexeddb.leveldb/${file}: Unable to create writable file (ChromeMethodBFE: 9::NewWritableFile::8)`;
    assert.equal(kept(exception("UnhandledRejection", message)), false, file);
  }
});

test("keeps other IO error rejections", () => {
  const message =
    "Non-Error promise rejection captured with value: IO error: /data/cache.json: Unable to create writable file";
  assert.equal(kept(exception("UnhandledRejection", message)), true);
});

test("drops a host script's undefined LIDNotifyId global", () => {
  // The host evaluates the snippet, so the only frame is <anonymous> and allowUrls passes.
  const evaluated = { filename: "<anonymous>", lineno: 1, colno: 1, in_app: true };
  assert.equal(kept(exception("ReferenceError", "LIDNotifyId is not defined", [evaluated])), false);
});

test("keeps other undefined globals from an evaluated script", () => {
  const evaluated = { filename: "<anonymous>", lineno: 1, colno: 1, in_app: true };
  for (const value of ["LIDNotifyIdx is not defined", "docsSearch is not defined"]) {
    assert.equal(kept(exception("ReferenceError", value, [evaluated])), true, value);
  }
});

test("drops a Picture-in-Picture request made without a user gesture", () => {
  // Browser features or extensions call it on the page's video; the only frame is native.
  const native = { filename: "[native code]", function: "requestPictureInPicture", in_app: true };
  const value = "The request is not triggered by a user activation.";
  assert.equal(kept(exception("NotAllowedError", value, [native])), false);
});

test("keeps other NotAllowedError rejections", () => {
  const native = { filename: "[native code]", function: "requestFullscreen", in_app: true };
  const value = "Permission denied by the user.";
  assert.equal(kept(exception("NotAllowedError", value, [native])), true);
});

test("drops XBrowser's injected autofill script calling its missing bridge global", () => {
  // XBrowser-family browsers inject via evaluateJavascript; the throw site is <anonymous>, so
  // allowUrls sees only Sentry's setTimeout wrapper in our chunk (DOCS-ENGINE-16).
  const timerWrapper = {
    filename: "app:///_next/static/chunks/3u-vo9sql_7c2.js",
    function: "n",
    lineno: 5,
    colno: 14159,
    in_app: true,
  };
  const autofill = {
    filename: "<anonymous>",
    function: "execute_auto_fill",
    lineno: 1,
    colno: 226,
    in_app: true,
  };
  const event = exception("ReferenceError", "xbrowser is not defined", [timerWrapper, autofill]);
  assert.equal(kept(event), false);
});

test("drops XBrowser's injected CSS script calling its missing bridge global", () => {
  // Reaches global_handlers.onerror with only <anonymous> frames, so allowUrls passes
  // (DOCS-ENGINE-17).
  const frames = [
    { filename: "<anonymous>", lineno: 1, colno: 1669, in_app: true },
    { filename: "<anonymous>", function: "needInjectCss", lineno: 1, colno: 1410, in_app: true },
  ];
  assert.equal(kept(exception("ReferenceError", "swbrowser is not defined", frames)), false);
});

test("keeps other undefined *browser globals from an injected script", () => {
  const frames = [
    { filename: "<anonymous>", lineno: 1, colno: 1669, in_app: true },
    { filename: "<anonymous>", function: "needInjectCss", lineno: 1, colno: 1410, in_app: true },
  ];
  for (const value of ["zzbrowser is not defined", "browser is not defined"]) {
    assert.equal(kept(exception("ReferenceError", value, frames)), true, value);
  }
});

test("keeps errors thrown by this build's code", () => {
  const frames = [ourFrame];
  assert.equal(
    kept(exception("TypeError", "O.filter(...).toSorted is not a function", frames)),
    true,
  );
  assert.equal(kept(exception("TypeError", "Failed to fetch", frames)), true);
  assert.equal(kept(exception("TypeError", "Failed to fetch (coder.com)", frames)), true);
});

test("drops errors whose top frame is outside this build's chunks", () => {
  const frames = [{ filename: "https://js.zi-scripts.com/zi-tag.js", in_app: false }];
  assert.equal(kept(exception("TypeError", "Something else", frames)), false);
});

// DOCS-ENGINE-1D: the LinkedIn Insight Tag's request failing through Similarweb's fetch wrapper,
// under our chunk's fetch instrumentation (the top frame).
const insightFrame = { filename: "app:///li.lms-analytics/insight.min.js", in_app: true };
const frameAntFrames = [
  { filename: "app:///frame_ant/frame_ant.js", function: "window.fetch", in_app: true },
  { filename: "app:///frame_ant/frame_ant.js", function: "o", in_app: true },
];
const instrumentationFrame = {
  filename: "app:///_next/static/chunks/38wkh8vpmxjrh.js",
  function: "Object.apply",
  in_app: true,
};

function unhandledFetch(value, frames, pageUrl = "https://coder.com/docs/install") {
  const event = exception("TypeError", value, frames);
  event.exception.values[0].mechanism = {
    type: "auto.browser.global_handlers.onunhandledrejection",
    handled: false,
  };
  if (pageUrl) event.request = { url: pageUrl };
  return event;
}

function sent(event) {
  return kept(event) && !isInjectedFetchWrapperFailure(event);
}

test("drops another host's failed request through Similarweb's fetch wrapper", () => {
  const frames = [insightFrame, ...frameAntFrames, instrumentationFrame];
  for (const value of [
    "Failed to fetch (analytics.google.com)",
    "Load failed (analytics.google.com)",
    "NetworkError when attempting to fetch resource. (analytics.google.com)",
  ]) {
    const event = unhandledFetch(value, frames);
    // allowUrls and ignoreErrors pass it: the top frame is ours and the host isn't blocked.
    assert.equal(kept(event), true, value);
    assert.equal(sent(event), false, value);
  }
});

test("matches the wrapper by its frames' abs_path too", () => {
  const frames = [
    insightFrame,
    { filename: "<anonymous>", abs_path: "chrome-extension://abc/frame_ant/frame_ant.js" },
    instrumentationFrame,
  ];
  assert.equal(sent(unhandledFetch("Failed to fetch (analytics.google.com)", frames)), false);
});

test("keeps the LinkedIn Insight Tag's failed request through the wrapper (DOCS-ENGINE-1D)", () => {
  const frames = [insightFrame, ...frameAntFrames, instrumentationFrame];
  for (const value of [
    "Failed to fetch (px.ads.linkedin.com)",
    "Load failed (px.ads.linkedin.com)",
    "NetworkError when attempting to fetch resource. (px.ads.linkedin.com)",
  ]) {
    assert.equal(sent(unhandledFetch(value, frames)), true, value);
  }
});

test("keeps the page's own host's failed request through the wrapper, which can be ours", () => {
  const frames = [ourFrame, ...frameAntFrames, instrumentationFrame];
  assert.equal(sent(unhandledFetch("Failed to fetch (coder.com)", frames)), true);
});

test("keeps failed requests that the wrapper didn't touch", () => {
  const frames = [insightFrame, instrumentationFrame];
  assert.equal(sent(unhandledFetch("Failed to fetch (px.ads.linkedin.com)", frames)), true);
});

test("keeps other errors and handled captures that pass through the wrapper", () => {
  const frames = [insightFrame, ...frameAntFrames, instrumentationFrame];
  const other = unhandledFetch("Cannot read properties of undefined (reading 'x')", frames);
  assert.equal(sent(other), true);
  const handled = unhandledFetch("Failed to fetch (px.ads.linkedin.com)", frames);
  handled.exception.values[0].mechanism.handled = true;
  assert.equal(sent(handled), true);
  assert.equal(sent(unhandledFetch("Failed to fetch", frames)), true);
  const noPage = unhandledFetch("Failed to fetch (px.ads.linkedin.com)", frames, null);
  assert.equal(sent(noPage), true);
});
