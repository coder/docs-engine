import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { DocsRenderContext } from "@coder/docs-config";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { PremiumCallout } from "./annotations.js";
import {
  DocsContextProvider,
  Experimental,
  Premium,
  Var,
  type DocsContextSource,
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

// The shape the compiler always emits: a `PremiumCallout` first child, then
// the body. A fresh element per call, so nothing is shared across renders.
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
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
  await render({ license: "oss", features: {}, vars: {} }, block);
  assert.match(container.innerHTML, /Callout\./);
  await render(premium, block);
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
});

test("Premium with no callout child renders the body under premium and oss", async () => {
  const bodyOnly = (
    <Premium>
      <p>Only body.</p>
    </Premium>
  );
  await render(premium, bodyOnly);
  assert.match(container.innerHTML, /Only body\./);
  await render({ license: "oss", features: {}, vars: {} }, bodyOnly);
  assert.match(container.innerHTML, /Only body\./);
  assert.match(container.innerHTML, /Premium</, "the label still shows with no callout");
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
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body before\./);
  assert.match(container.innerHTML, /Body after\./);
  await render({ license: "oss", features: {}, vars: {} }, calloutNotFirst);
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body before\./);
  assert.match(container.innerHTML, /Body after\./);
});

test("Experimental renders labelled when the flag is on and nothing when off or unresolved", async () => {
  const on = (
    <Experimental flag="workspace-proxies" displayName="Workspace Proxies">
      <p>Flag body.</p>
    </Experimental>
  );
  await render(premium, on);
  assert.match(container.innerHTML, /Experimental: Workspace Proxies/);
  assert.match(container.innerHTML, /Flag body\./);
  await render(
    premium,
    <Experimental flag="off" displayName="Off">
      <p>Hidden.</p>
    </Experimental>,
  );
  assert.doesNotMatch(container.innerHTML, /Hidden\./);
  await render(undefined, on);
  assert.doesNotMatch(container.innerHTML, /Flag body\./);
});

test("Experimental never reads prototype-chain flags", async () => {
  await render(
    premium,
    <Experimental flag="__proto__" displayName="Proto">
      <p>Never.</p>
    </Experimental>,
  );
  assert.doesNotMatch(container.innerHTML, /Never\./);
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
    const html = renderToString(
      <DocsContextProvider source={premium}>
        <p>
          before
          <Var name={name} />
          after
        </p>
      </DocsContextProvider>,
    );
    assert.match(html, /before/);
    assert.match(html, /after/);
    assert.doesNotMatch(html, /object Object|function Object/i);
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
  assert.match(
    container.innerHTML,
    /Callout\./,
    "the callout is present while the fetch is pending",
  );
  assert.match(container.innerHTML, /Body\./);
  await act(async () => {
    release(premium);
  });
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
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
  assert.doesNotMatch(
    container.innerHTML,
    /Flag body\./,
    "nothing renders while the fetch is pending",
  );
  await act(async () => {
    release({ license: "oss", features: { "workspace-proxies": true }, vars: {} });
  });
  assert.match(container.innerHTML, /Experimental: Workspace Proxies/);
  assert.match(container.innerHTML, /Flag body\./);
});

test("a rejected or malformed fetch leaves the callout in place", async () => {
  await render({ fetch: () => Promise.reject(new Error("down")) }, premiumBlock());
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
  await render(
    { fetch: () => Promise.resolve({ license: "enterprise" } as unknown as DocsRenderContext) },
    premiumBlock(),
  );
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
});

test("a malformed payload fails closed immediately without spending the retry budget", async () => {
  // A schema violation is deterministic: refetching the same endpoint cannot
  // fix it, so a parse failure must not burn the retries (and their backoff).
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return Promise.resolve({ license: "enterprise" } as unknown as DocsRenderContext);
    },
  };
  await render(source, premiumBlock());
  // Wait out the full retry window (250ms + 500ms backoff) to prove no retry fires.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
  });
  assert.equal(calls, 1, "a parse failure is not retried");
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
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
  assert.match(container.innerHTML, /Callout\./, "the callout is present until the retry lands");
  // The first retry fires after one backoff interval (250ms); wait it out.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  assert.equal(calls, 2);
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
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
  assert.match(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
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
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await render(source, premiumBlock());
  assert.equal(calls, 1, "the remount reuses the fetch cached for this source object");
  assert.doesNotMatch(container.innerHTML, /Callout\./);
  assert.match(container.innerHTML, /Body\./);
});
