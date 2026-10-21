import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BETA_BANNER_HEIGHT_VAR,
  BetaBanner,
  DEFAULT_MESSAGE,
  betaBannerHref,
  betaBannerLinkLabel,
  betaBannerLinkText,
  betaBannerStorageKey,
  isSafeLegacyBase,
  shouldShowBetaBanner,
} from "./beta-banner.js";
import { resetVersionsDocumentCache } from "./versions-document-client.js";

const legacy = "https://coder.com/docs";
const enabled = {
  enabled: true,
  legacyBase: legacy,
  betaBase: "https://coder.com/beta-docs",
  message: null,
};

test("betaBannerHref maps mainline, line, tag, and empty slug onto the legacy site", () => {
  assert.equal(
    betaBannerHref(legacy, { id: "2.37", root: true }, ["admin", "users"]),
    `${legacy}/admin/users`,
  );
  assert.equal(
    betaBannerHref(legacy, { id: "2.36", root: false }, ["admin", "users"]),
    `${legacy}/v2.36/admin/users`,
  );
  assert.equal(
    betaBannerHref(legacy, { id: "2.36.4", root: false }, ["install"]),
    `${legacy}/v2.36/install`,
  );
  assert.equal(betaBannerHref(legacy, { id: "2.37", root: true }, []), legacy);
  assert.equal(betaBannerHref(legacy, { id: "2.36", root: false }, []), `${legacy}/v2.36`);
  assert.equal(
    betaBannerHref(legacy, { id: "2.36", root: false }, ["a b", "c/d"]),
    `${legacy}/v2.36/a%20b/c%2Fd`,
  );
});

test("betaBannerLinkText names the version and the page the link lands on", () => {
  assert.equal(
    betaBannerLinkText({ id: "2.37", root: true }, "Managing users"),
    "Coder 2.37 docs - Managing users",
  );
  assert.equal(
    betaBannerLinkText({ id: "2.36", root: false }, "Managing users"),
    "Coder 2.36 docs - Managing users",
  );
  // A tag keeps its own id in the text even though the href goes to its line.
  assert.equal(
    betaBannerLinkText({ id: "2.36.1", root: false }, "Managing users"),
    "Coder 2.36.1 docs - Managing users",
  );
  assert.equal(betaBannerLinkText({ id: "2.36", root: false }, null), "Coder 2.36 docs");
  assert.equal(betaBannerLinkText({ id: "2.36", root: false }, ""), "Coder 2.36 docs");
  assert.equal(betaBannerLinkText({ id: "2.36", root: false }, "  "), "Coder 2.36 docs");
});

test("shouldShowBetaBanner is true only for an enabled banner on a non-development version", () => {
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.36", channel: "stable", root: false }), true);
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.36.4", root: false }), true);
  assert.equal(
    shouldShowBetaBanner({ ...enabled, enabled: false }, { id: "2.36", root: false }),
    false,
  );
  assert.equal(shouldShowBetaBanner(null, { id: "2.36", root: false }), false);
  assert.equal(shouldShowBetaBanner(undefined, { id: "2.36", root: false }), false);
  assert.equal(
    shouldShowBetaBanner(enabled, { id: "main", channel: "development", root: false }),
    false,
  );
  assert.equal(shouldShowBetaBanner(enabled, { id: "main", root: false }), false);
  assert.equal(
    shouldShowBetaBanner(enabled, { id: "2.38", channel: "development", root: false }),
    false,
  );
  assert.equal(shouldShowBetaBanner(enabled, null), false);
});

test("betaBannerStorageKey changes with the message so a new message reappears once", () => {
  assert.notEqual(betaBannerStorageKey("a"), betaBannerStorageKey("b"));
  assert.equal(betaBannerStorageKey(null), betaBannerStorageKey(null));
  assert.match(betaBannerStorageKey("x"), /^coder-docs-beta-banner:/);
  // No manifest message means the reader saw the default, so the key names the
  // default: a reader who dismissed earlier wording meets the current one once.
  assert.equal(betaBannerStorageKey(null), betaBannerStorageKey(DEFAULT_MESSAGE));
  assert.notEqual(betaBannerStorageKey(null), "coder-docs-beta-banner:");
});

test("betaBannerLinkLabel puts the lead in the link's accessible name", () => {
  const version = { id: "2.36", root: false };
  assert.equal(
    betaBannerLinkLabel(DEFAULT_MESSAGE, version, "Managing users"),
    "Switch back to the classic docs site: Coder 2.36 docs - Managing users",
  );
  // The visible text is contained verbatim, so the label-in-name rule holds
  // and a voice-control reader can say what the link shows.
  assert.ok(
    betaBannerLinkLabel(DEFAULT_MESSAGE, version, "Managing users").includes(
      betaBannerLinkText(version, "Managing users"),
    ),
  );
  assert.equal(betaBannerLinkLabel("Custom lead", version, null), "Custom lead Coder 2.36 docs");
  assert.equal(betaBannerLinkLabel("  ", version, null), "Coder 2.36 docs");
});

test("isSafeLegacyBase accepts only an https://coder.com URL with no query, fragment, trailing slash, or masked whitespace", () => {
  assert.equal(isSafeLegacyBase("javascript:alert(1)"), false);
  assert.equal(isSafeLegacyBase("data:text/html,x"), false);
  assert.equal(isSafeLegacyBase("//evil.example/docs"), false);
  assert.equal(isSafeLegacyBase("http://coder.com/docs"), false);
  assert.equal(isSafeLegacyBase("https://coder.com/docs/"), false);
  assert.equal(isSafeLegacyBase(" https://coder.com/docs"), false);
  assert.equal(isSafeLegacyBase("https://coder.com/docs?"), false);
  assert.equal(isSafeLegacyBase("https://coder.com/docs#"), false);
  assert.equal(isSafeLegacyBase("https://coder.com//docs"), false);
  assert.equal(isSafeLegacyBase("https://evil.example/docs"), false);
  assert.equal(isSafeLegacyBase("https://coder.com.evil.example/docs"), false);
  assert.equal(isSafeLegacyBase("https://user@coder.com/docs"), false);
  assert.equal(isSafeLegacyBase("https://coder.com/docs"), true);
});

test("shouldShowBetaBanner allowlists release-shaped ids only", () => {
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.36", channel: "stable", root: false }), true);
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.36.4", root: false }), true);
  assert.equal(shouldShowBetaBanner(enabled, { id: "next", root: false }), false);
  assert.equal(shouldShowBetaBanner(enabled, { id: "main", root: false }), false);
  assert.equal(shouldShowBetaBanner(enabled, { id: "2.38-rc", root: false }), false);
});

test("shouldShowBetaBanner hides when the manifest's legacyBase is not a safe link", () => {
  assert.equal(
    shouldShowBetaBanner(
      { ...enabled, legacyBase: "javascript:alert(1)" },
      { id: "2.36", root: false },
    ),
    false,
  );
  assert.equal(
    shouldShowBetaBanner(
      { ...enabled, legacyBase: "//evil.example/docs" },
      { id: "2.36", root: false },
    ),
    false,
  );
});

test("BetaBanner renders nothing before data", () => {
  const html = renderToStaticMarkup(
    <BetaBanner
      versionsUrl="/beta-docs/versions.json"
      version={{ id: "2.36", root: false }}
      title={null}
      slug={["install"]}
    />,
  );
  assert.equal(html, "");
});

const doc = {
  schemaVersion: 1,
  lines: [],
  development: null,
  tags: [],
  mainline: "2.37",
  generatedAt: "",
  banner: enabled,
};
function fakeFetch(body: unknown, status = 200): typeof fetch {
  return async () => new Response(JSON.stringify(body), { status });
}
function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    map,
  };
}

let container: HTMLElement;
let root: Root;
beforeEach(() => {
  resetVersionsDocumentCache();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

test(
  "BetaBanner shows on a line page with the legacy link, and hides on main",
  { timeout: 5000 },
  async () => {
    const storage = memoryStorage();
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/beta-docs/versions.json"
          version={{ id: "2.36", channel: "stable", root: false }}
          title={null}
          slug={["admin", "users"]}
          fetchImpl={fakeFetch(doc)}
          storage={storage}
        />,
      );
    });
    await settle();
    const region = container.querySelector('[role="region"]');
    assert.ok(region, "banner region rendered");
    assert.equal(region?.getAttribute("aria-label"), "Beta documentation notice");
    assert.equal(container.querySelector("a")?.getAttribute("href"), `${legacy}/v2.36/admin/users`);
    assert.equal(container.querySelector("script"), null);
    assert.equal(container.querySelector("[style]"), null);

    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/beta-docs/versions.json"
          version={{ id: "main", channel: "development", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch(doc)}
          storage={storage}
        />,
      );
    });
    await settle();
    assert.equal(container.querySelector('[role="region"]'), null);
  },
);

test(
  "BetaBanner reads a prior dismissal from storage, and shows again once the message changes",
  { timeout: 5000 },
  async () => {
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/e.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch(doc)}
          storage={memoryStorage({ [betaBannerStorageKey(null)]: "1" })}
        />,
      );
    });
    await settle();
    assert.equal(
      container.querySelector('[role="region"]'),
      null,
      "a seeded dismissal hides the banner",
    );

    resetVersionsDocumentCache();
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/f.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch({ ...doc, banner: { ...enabled, message: "New text" } })}
          storage={memoryStorage({ [betaBannerStorageKey(null)]: "1" })}
        />,
      );
    });
    await settle();
    assert.ok(
      container.querySelector('[role="region"]'),
      "a changed message reappears once even though the old key is dismissed",
    );

    // The same rule for wording that lives in this file rather than the
    // manifest: a reader who dismissed an earlier default is not left with the
    // current one silently suppressed.
    resetVersionsDocumentCache();
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/g.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch(doc)}
          storage={memoryStorage({ "coder-docs-beta-banner:You are reading the beta docs.": "1" })}
        />,
      );
    });
    await settle();
    assert.ok(
      container.querySelector('[role="region"]'),
      "a dismissal recorded against earlier default wording does not hide the current default",
    );
  },
);

test(
  "BetaBanner hides when disabled, on fetch failure, and after dismissal, tolerating a throwing storage",
  { timeout: 5000 },
  async () => {
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/a.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch({ ...doc, banner: { ...enabled, enabled: false } })}
          storage={memoryStorage()}
        />,
      );
    });
    await settle();
    assert.equal(container.querySelector('[role="region"]'), null);

    resetVersionsDocumentCache();
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/b.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch("x", 500)}
          storage={memoryStorage()}
        />,
      );
    });
    await settle();
    assert.equal(container.querySelector('[role="region"]'), null);

    resetVersionsDocumentCache();
    const storage = memoryStorage();
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/c.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch(doc)}
          storage={storage}
        />,
      );
    });
    await settle();
    const button = container.querySelector("button");
    assert.ok(button, "dismiss button rendered");
    await act(async () => {
      button?.click();
    });
    assert.equal(container.querySelector('[role="region"]'), null);
    assert.equal(storage.map.get(betaBannerStorageKey(null)), "1");

    resetVersionsDocumentCache();
    const throwing = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    await act(async () => {
      root.render(
        <BetaBanner
          versionsUrl="/d.json"
          version={{ id: "2.36", root: false }}
          title={null}
          slug={[]}
          fetchImpl={fakeFetch(doc)}
          storage={throwing}
        />,
      );
    });
    await settle();
    assert.ok(
      container.querySelector('[role="region"]'),
      "a throwing storage still shows the banner",
    );
    // The click must hide the banner for this page even when the dismissal
    // cannot be persisted: `dismissedKey` carries it, not the storage read.
    const throwingButton = container.querySelector("button");
    assert.ok(throwingButton, "dismiss button rendered with a throwing storage");
    await act(async () => {
      throwingButton?.click();
    });
    assert.equal(
      container.querySelector('[role="region"]'),
      null,
      "click hides the banner despite a throwing storage",
    );
  },
);

test("BetaBanner leads with the default message and names the page in the link", async () => {
  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/title.json"
        version={{ id: "2.36", channel: "stable", root: false }}
        title="Managing users"
        slug={["admin", "users"]}
        fetchImpl={fakeFetch(doc)}
        storage={memoryStorage()}
      />,
    );
  });
  await settle();
  assert.equal(
    container.querySelector('[role="region"] span')?.textContent,
    "Switch back to the classic docs site:",
  );
  const link = container.querySelector('[role="region"] a');
  assert.equal(link?.textContent, "Coder 2.36 docs - Managing users");
  assert.equal(link?.getAttribute("href"), `${legacy}/v2.36/admin/users`);
  // Below `sm` the lead is not rendered to anyone, so the link carries the
  // whole sentence in its accessible name, and the visible lead is hidden from
  // assistive technology to keep it from being announced twice.
  assert.equal(
    link?.getAttribute("aria-label"),
    "Switch back to the classic docs site: Coder 2.36 docs - Managing users",
  );
  assert.equal(
    container.querySelector('[role="region"] span')?.getAttribute("aria-hidden"),
    "true",
  );
  // A long page title wraps inside the floating card instead of being clipped.
  assert.match(link?.getAttribute("class") ?? "", /\bbreak-words\b/);
  assert.doesNotMatch(link?.getAttribute("class") ?? "", /\btruncate\b/);
  const dismiss = container.querySelector('[role="region"] button');
  assert.match(dismiss?.getAttribute("class") ?? "", /\babsolute\b/);
  assert.match(dismiss?.getAttribute("class") ?? "", /\bsize-7\b/);
  assert.equal(dismiss?.textContent, "");
  assert.equal(dismiss?.querySelector("svg")?.getAttribute("aria-hidden"), "true");

  // A manifest message replaces the lead; the link text is ours either way.
  resetVersionsDocumentCache();
  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/title-override.json"
        version={{ id: "2.36", channel: "stable", root: false }}
        title="Managing users"
        slug={["admin", "users"]}
        fetchImpl={fakeFetch({ ...doc, banner: { ...enabled, message: "Custom lead" } })}
        storage={memoryStorage()}
      />,
    );
  });
  await settle();
  assert.equal(container.querySelector('[role="region"] span')?.textContent, "Custom lead");
  assert.equal(
    container.querySelector('[role="region"] a')?.textContent,
    "Coder 2.36 docs - Managing users",
  );
  assert.equal(
    container.querySelector('[role="region"] a')?.getAttribute("aria-label"),
    "Custom lead Coder 2.36 docs - Managing users",
  );
});

test("BetaBanner falls back to the version alone when the page has no title", async () => {
  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/untitled.json"
        version={{ id: "2.36", channel: "stable", root: false }}
        title={null}
        slug={[]}
        fetchImpl={fakeFetch(doc)}
        storage={memoryStorage()}
      />,
    );
  });
  await settle();
  assert.equal(container.querySelector('[role="region"] a')?.textContent, "Coder 2.36 docs");
});

test("the banner floats over the content and hides nothing at any width", async () => {
  // A fixed element takes no layout space, so the banner's late arrival
  // (after /versions.json answers) moves nothing and adds no height to a
  // layout that already fills the viewport. Because the card can wrap, the
  // message and the link both stay visible on a phone.
  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/sm.json"
        version={{ id: "2.36", root: false }}
        title={null}
        slug={[]}
        fetchImpl={fakeFetch(doc)}
        storage={memoryStorage()}
      />,
    );
  });
  await settle();
  const region = container.querySelector('[role="region"]');
  const regionClasses = region?.getAttribute("class") ?? "";
  assert.match(regionClasses, /\bfixed\b/, "floats over the content");
  assert.doesNotMatch(regionClasses, /\b(sticky|h-10|whitespace-nowrap)\b/, "reserves no row");
  const message = container.querySelector('[role="region"] span');
  assert.ok(message, "the message is rendered");
  assert.doesNotMatch(message?.getAttribute("class") ?? "", /\bhidden\b/, "never hidden");
  const link = container.querySelector('[role="region"] a');
  assert.doesNotMatch(link?.getAttribute("class") ?? "", /\b(hidden|truncate)\b/, "never clipped");
});

async function renderShownBanner(storage = memoryStorage()) {
  await act(async () => {
    root.render(
      <BetaBanner
        versionsUrl="/escape.json"
        version={{ id: "2.36", root: false }}
        title={null}
        slug={[]}
        fetchImpl={fakeFetch(doc)}
        storage={storage}
      />,
    );
  });
  await settle();
  return storage;
}

function pressEscape(init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
    ...init,
  });
  act(() => {
    document.body.dispatchEvent(event);
  });
  return event;
}

test("Escape elsewhere on the page hides the banner for this page load but doesn't remember it", async () => {
  const storage = await renderShownBanner();
  assert.ok(container.querySelector('[role="region"]'));
  pressEscape();
  assert.equal(container.querySelector('[role="region"]'), null, "hidden now");
  assert.equal(storage.map.get(betaBannerStorageKey(null)), undefined, "not remembered");
  // A fresh mount stands in for the next page load: the banner is back.
  act(() => root.unmount());
  root = createRoot(container);
  await renderShownBanner(storage);
  assert.ok(container.querySelector('[role="region"]'), "shown again on the next load");
});

test("Escape with focus inside the banner dismisses it and remembers it", async () => {
  const storage = await renderShownBanner();
  const link = container.querySelector<HTMLAnchorElement>('[role="region"] a');
  assert.ok(link, "the notice link is rendered");
  act(() => link.focus());
  pressEscape();
  assert.equal(container.querySelector('[role="region"]'), null);
  assert.equal(storage.map.get(betaBannerStorageKey(null)), "1");
});

test("Escape leaves the banner alone while a dialog is open or the key was already handled", async () => {
  await renderShownBanner();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("data-state", "open");
  document.body.appendChild(dialog);
  try {
    pressEscape();
    assert.ok(container.querySelector('[role="region"]'), "an open dialog owns Escape");
  } finally {
    dialog.remove();
  }
  document.addEventListener("keydown", (event) => event.preventDefault(), {
    once: true,
    capture: true,
  });
  pressEscape();
  assert.ok(container.querySelector('[role="region"]'), "a handled Escape is not reused");
  pressEscape();
  assert.equal(container.querySelector('[role="region"]'), null);
});

test("Escape still dismisses the banner when a closed dialog is left in the DOM", async () => {
  // react-medium-image-zoom (rendered by every MDX image) portals a
  // <dialog role="dialog"> once an image has loaded and leaves it there
  // whether or not it is zoomed, so OPEN_OVERLAY must not match it while closed.
  await renderShownBanner();
  const closedDialog = document.createElement("dialog");
  closedDialog.setAttribute("role", "dialog");
  closedDialog.setAttribute("aria-modal", "true");
  document.body.appendChild(closedDialog);
  try {
    pressEscape();
    assert.equal(
      container.querySelector('[role="region"]'),
      null,
      "a closed dialog left in the DOM must not block Escape",
    );
  } finally {
    closedDialog.remove();
  }
});

test("dismissing while focus is inside the card moves focus to stable content, then drops the temporary tabindex", async () => {
  const ndPage = document.createElement("article");
  ndPage.id = "nd-page";
  document.body.appendChild(ndPage);
  try {
    await renderShownBanner();
    const button = container.querySelector('[role="region"] button') as HTMLButtonElement;
    button.focus();
    await act(async () => {
      button.click();
    });
    assert.equal(document.activeElement, ndPage, "focus moves to stable content, not <body>");
    assert.equal(ndPage.getAttribute("tabindex"), "-1");
    ndPage.blur();
    assert.equal(ndPage.hasAttribute("tabindex"), false, "the temporary tabindex does not linger");
  } finally {
    ndPage.remove();
  }
});

test("the shown banner reserves its height as scroll padding and releases it on dismissal", async () => {
  const observers: ResizeObserverCallback[] = [];
  const RealResizeObserver = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      observers.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  let height = 110;
  const realRect = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    return this.getAttribute("role") === "region" ? ({ height } as DOMRect) : realRect.call(this);
  };
  const html = document.documentElement;
  try {
    await renderShownBanner();
    assert.equal(html.style.getPropertyValue(BETA_BANNER_HEIGHT_VAR), "110px");
    assert.match(
      html.style.getPropertyValue("scroll-padding-bottom"),
      /var\(--beta-banner-height\)/,
    );
    assert.match(
      document.body.style.getPropertyValue("margin-bottom"),
      /var\(--beta-banner-height\)/,
    );

    height = 46;
    act(() => {
      for (const callback of observers) callback([], {} as ResizeObserver);
    });
    assert.equal(html.style.getPropertyValue(BETA_BANNER_HEIGHT_VAR), "46px");

    await act(async () => {
      (container.querySelector('[role="region"] button') as HTMLButtonElement).click();
    });
    assert.equal(html.style.getPropertyValue(BETA_BANNER_HEIGHT_VAR), "");
    assert.equal(html.style.getPropertyValue("scroll-padding-bottom"), "");
    assert.equal(document.body.style.getPropertyValue("margin-bottom"), "");
  } finally {
    globalThis.ResizeObserver = RealResizeObserver;
    HTMLElement.prototype.getBoundingClientRect = realRect;
  }
});
