import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { DocsRenderContext } from "@coder/docs-config";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { renderToFragment } from "../test/dom.js";
import { PremiumCallout } from "./annotations.js";
import {
  DocsContextProvider,
  type DocsContextSource,
  Experimental,
  Premium,
  Var,
} from "./docs-context.js";

// Rendered against a real jsdom DOM (test/jsdom-setup.mjs preload) so the
// fetch-delivered context path exercises actual effects, not a reimplementation.

let container: HTMLElement;
let root: Root;

beforeEach(() => {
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

const premium: DocsRenderContext = {
  license: "premium",
  features: { "workspace-proxies": true, off: false },
  vars: { access_url: "https://coder.example.com" },
};

async function render(source: DocsContextSource | undefined, children: React.ReactNode) {
  await act(async () => {
    root.render(<DocsContextProvider source={source}>{children}</DocsContextProvider>);
  });
}

// The fixtures below each render a single `<p>` per piece of text, so an
// exact-text match on the rendered paragraphs stands in for the old
// `container.innerHTML` regex without weakening what's asserted.
function hasParagraph(text: string): boolean {
  return [...container.querySelectorAll("p")].some((p) => p.textContent === text);
}

// The shape the compiler always emits: a `PremiumCallout` first child, then
// the body. A fresh element per call, so nothing is shared across renders.
// A payload off the wire is untyped until the schema parses it; this one lacks
// `features` and `vars`.
const malformedPayload = '{"license":"enterprise"}';

function premiumBlock() {
  return (
    <Premium>
      <PremiumCallout>
        <p>Callout.</p>
      </PremiumCallout>
      <p>Body.</p>
    </Premium>
  );
}

test("Premium shows the callout for an unresolved or oss context and hides it for premium", async () => {
  const block = (
    <Premium>
      <PremiumCallout>
        <p>Callout.</p>
      </PremiumCallout>
      <p>Body.</p>
    </Premium>
  );
  await render(undefined, block);
  assert.ok(container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
  await render({ license: "oss", features: {}, vars: {} }, block);
  assert.ok(container.textContent?.includes("Callout."));
  await render(premium, block);
  assert.ok(!container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});

test("Premium with no callout child renders the body under premium and oss", async () => {
  const bodyOnly = (
    <Premium>
      <p>Only body.</p>
    </Premium>
  );
  await render(premium, bodyOnly);
  assert.ok(container.textContent?.includes("Only body."));
  await render({ license: "oss", features: {}, vars: {} }, bodyOnly);
  assert.ok(container.textContent?.includes("Only body."));
  assert.equal(
    container.querySelector(".docs-annotation-label")?.textContent,
    "Premium",
    "the label still shows with no callout",
  );
});

test("Premium recognises its callout by type wherever it appears, not by position", async () => {
  const calloutNotFirst = (
    <Premium>
      <p>Body before.</p>
      <PremiumCallout>
        <p>Callout.</p>
      </PremiumCallout>
      <p>Body after.</p>
    </Premium>
  );
  await render(premium, calloutNotFirst);
  assert.ok(!container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body before."));
  assert.ok(container.textContent?.includes("Body after."));
  await render({ license: "oss", features: {}, vars: {} }, calloutNotFirst);
  assert.ok(container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body before."));
  assert.ok(container.textContent?.includes("Body after."));
});

test("Experimental renders labelled when the flag is on and nothing when off or unresolved", async () => {
  const on = (
    <Experimental flag="workspace-proxies" displayName="Workspace Proxies">
      <p>Flag body.</p>
    </Experimental>
  );
  await render(premium, on);
  assert.ok(container.textContent?.includes("Experimental: Workspace Proxies"));
  assert.ok(container.textContent?.includes("Flag body."));
  await render(
    premium,
    <Experimental flag="off" displayName="Off">
      <p>Hidden.</p>
    </Experimental>,
  );
  assert.ok(!container.textContent?.includes("Hidden."));
  await render(undefined, on);
  assert.ok(!container.textContent?.includes("Flag body."));
});

test("Experimental never reads prototype-chain flags", async () => {
  await render(
    premium,
    <Experimental flag="__proto__" displayName="Proto">
      <p>Never.</p>
    </Experimental>,
  );
  assert.ok(!container.textContent?.includes("Never."));
});

test("Var renders the deployment value, and nothing for an unknown name", async () => {
  await render(
    premium,
    <p>
      URL: <Var name="access_url" />
    </p>,
  );
  assert.equal(container.textContent, "URL: https://coder.example.com");
  await render(
    premium,
    <p>
      URL: <Var name="missing" />
    </p>,
  );
  assert.equal(container.textContent, "URL: ");
});

test("Var renders nothing for prototype-chain names and does not throw in renderToString", () => {
  // `<span data-var="__proto__">` passes the marker regex in the sync
  // pipeline; a bare `ctx.vars[name]` index hands `Object.prototype` to React
  // as a child, which throws in renderToString and fails the static-export
  // build of every page carrying the doc.
  for (const name of ["__proto__", "constructor"]) {
    const root = renderToFragment(
      <DocsContextProvider source={premium}>
        <p>
          before
          <Var name={name} />
          after
        </p>
      </DocsContextProvider>,
    );
    const text = root.textContent ?? "";
    assert.ok(text.includes("before"));
    assert.ok(text.includes("after"));
    const lowered = text.toLowerCase();
    assert.ok(!lowered.includes("object object") && !lowered.includes("function object"));
  }
});

const noop = () => {};

test("a fetched premium context resolves and the callout disappears; the body renders throughout", async () => {
  let release: (ctx: DocsRenderContext) => void = noop;
  const source: DocsContextSource = {
    fetch: () =>
      new Promise<DocsRenderContext>((resolve) => {
        release = resolve;
      }),
  };
  await render(source, premiumBlock());
  assert.ok(
    container.textContent?.includes("Callout."),
    "the callout is present while the fetch is pending",
  );
  assert.ok(container.textContent?.includes("Body."));
  await act(async () => {
    release(premium);
  });
  assert.ok(!container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});

test("a fetched context resolves and the Experimental body appears; nothing renders before then", async () => {
  let release: (ctx: DocsRenderContext) => void = noop;
  const source: DocsContextSource = {
    fetch: () =>
      new Promise<DocsRenderContext>((resolve) => {
        release = resolve;
      }),
  };
  const block = (
    <Experimental flag="workspace-proxies" displayName="Workspace Proxies">
      <p>Flag body.</p>
    </Experimental>
  );
  await render(source, block);
  assert.ok(
    !container.textContent?.includes("Flag body."),
    "nothing renders while the fetch is pending",
  );
  await act(async () => {
    release({ license: "oss", features: { "workspace-proxies": true }, vars: {} });
  });
  assert.ok(container.textContent?.includes("Experimental: Workspace Proxies"));
  assert.ok(container.textContent?.includes("Flag body."));
});

test("a rejected or malformed fetch leaves the callout in place", async () => {
  await render({ fetch: () => Promise.reject(new Error("down")) }, premiumBlock());
  assert.ok(container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
  await render({ fetch: () => Promise.resolve(JSON.parse(malformedPayload)) }, premiumBlock());
  assert.ok(container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});

test("a malformed payload fails closed immediately without spending the retry budget", async () => {
  // A schema violation is deterministic: refetching the same endpoint cannot
  // fix it, so a parse failure must not burn the retries (and their backoff).
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return Promise.resolve(JSON.parse(malformedPayload));
    },
  };
  await render(source, premiumBlock());
  // Wait out the full retry window (250ms + 500ms backoff) to prove no retry fires.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
  });
  assert.equal(calls, 1, "a parse failure is not retried");
  assert.ok(container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});

test("a rejected fetch retries and gates open when the retry succeeds", async () => {
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error("down")) : Promise.resolve(premium);
    },
  };
  await render(source, premiumBlock());
  assert.ok(
    container.textContent?.includes("Callout."),
    "the callout is present until the retry lands",
  );
  // The first retry fires after one backoff interval (250ms); wait it out.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  assert.equal(calls, 2);
  assert.ok(!container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});

test("a fetch that keeps failing stops after bounded retries and stays fail-closed", async () => {
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return Promise.reject(new Error("down"));
    },
  };
  await render(source, premiumBlock());
  // Both retries (250ms and 500ms backoff) land within this window.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });
  assert.equal(calls, 3, "one initial attempt plus two retries, then it stops");
  assert.ok(container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});

test("remounting with the identical source object does not refetch", async () => {
  // A same-root re-render never re-fires `useEffect([source])`, so only a full
  // unmount/remount (or a strict-mode effect replay) can observe the per-source
  // dedupe: without it, each remount's effect starts a fresh fetch.
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return Promise.resolve(premium);
    },
  };
  await render(source, premiumBlock());
  assert.ok(!container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await render(source, premiumBlock());
  assert.equal(calls, 1, "the remount reuses the fetch cached for this source object");
  assert.ok(!container.textContent?.includes("Callout."));
  assert.ok(container.textContent?.includes("Body."));
});
