import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { DocsRenderContext } from "@coder/docs-config";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { DocsContextProvider, Gate, Var, type DocsContextSource } from "./docs-context.js";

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

test("Gate shows premium content only when the license grants it", async () => {
  await render(premium, <Gate cond="premium">secret</Gate>);
  assert.equal(container.textContent, "secret");
  await render({ license: "oss", features: {}, vars: {} }, <Gate cond="premium">secret</Gate>);
  assert.equal(container.textContent, "");
});

test("Gate cond=oss shows content only on oss deployments", async () => {
  await render({ license: "oss", features: {}, vars: {} }, <Gate cond="oss">upsell</Gate>);
  assert.equal(container.textContent, "upsell");
  await render(premium, <Gate cond="oss">upsell</Gate>);
  assert.equal(container.textContent, "");
});

test("Gate feature shows content only when the flag is on", async () => {
  await render(premium, <Gate feature="workspace-proxies">flagged</Gate>);
  assert.equal(container.textContent, "flagged");
  await render(premium, <Gate feature="off">flagged</Gate>);
  assert.equal(container.textContent, "");
  await render(premium, <Gate feature="unknown">flagged</Gate>);
  assert.equal(container.textContent, "");
});

test("Gate fails closed with no provider, no source, an unknown cond, or no props", async () => {
  await act(async () => {
    root.render(<Gate cond="premium">secret</Gate>);
  });
  assert.equal(container.textContent, "");
  await render(undefined, <Gate cond="premium">secret</Gate>);
  assert.equal(container.textContent, "");
  await render(premium, <Gate cond="enterprise">secret</Gate>);
  assert.equal(container.textContent, "");
  await render(premium, <Gate>secret</Gate>);
  assert.equal(container.textContent, "");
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

test("Gate feature ignores prototype-chain names (fail closed)", async () => {
  // `features["__proto__"]` on a bare index walks the prototype chain; only
  // the deployment's own flags may open a gate.
  await render(premium, <Gate feature="__proto__">secret</Gate>);
  assert.equal(container.textContent, "");
  await render(premium, <Gate feature="constructor">secret</Gate>);
  assert.equal(container.textContent, "");
  await render(premium, <Gate feature="hasOwnProperty">secret</Gate>);
  assert.equal(container.textContent, "");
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

test("a fetched context resolves and gates open; content is hidden until then", async () => {
  let release: (ctx: DocsRenderContext) => void = () => {};
  const source: DocsContextSource = {
    fetch: () =>
      new Promise<DocsRenderContext>((resolve) => {
        release = resolve;
      }),
  };
  await render(source, <Gate cond="premium">secret</Gate>);
  assert.equal(container.textContent, "", "hidden while the fetch is pending");
  await act(async () => {
    release(premium);
  });
  assert.equal(container.textContent, "secret");
});

test("a rejected or malformed fetch stays fail-closed", async () => {
  await render(
    { fetch: () => Promise.reject(new Error("down")) },
    <Gate cond="premium">secret</Gate>,
  );
  assert.equal(container.textContent, "");
  await render(
    { fetch: () => Promise.resolve({ license: "enterprise" } as unknown as DocsRenderContext) },
    <Gate cond="premium">secret</Gate>,
  );
  assert.equal(container.textContent, "");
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
  await render(source, <Gate cond="premium">secret</Gate>);
  // Wait out the full retry window (250ms + 500ms backoff) to prove no retry fires.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 900));
  });
  assert.equal(calls, 1, "a parse failure is not retried");
  assert.equal(container.textContent, "");
});

test("a rejected fetch retries and gates open when the retry succeeds", async () => {
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error("down")) : Promise.resolve(premium);
    },
  };
  await render(source, <Gate cond="premium">secret</Gate>);
  assert.equal(container.textContent, "", "hidden until the retry lands");
  // The first retry fires after one backoff interval (250ms); wait it out.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400));
  });
  assert.equal(calls, 2);
  assert.equal(container.textContent, "secret");
});

test("a fetch that keeps failing stops after bounded retries and stays fail-closed", async () => {
  let calls = 0;
  const source: DocsContextSource = {
    fetch: () => {
      calls += 1;
      return Promise.reject(new Error("down"));
    },
  };
  await render(source, <Gate cond="premium">secret</Gate>);
  // Both retries (250ms and 500ms backoff) land within this window.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });
  assert.equal(calls, 3, "one initial attempt plus two retries, then it stops");
  assert.equal(container.textContent, "");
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
  await render(source, <Gate cond="premium">secret</Gate>);
  assert.equal(container.textContent, "secret");
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await render(source, <Gate cond="premium">secret</Gate>);
  assert.equal(calls, 1, "the remount reuses the fetch cached for this source object");
  assert.equal(container.textContent, "secret");
});

test("a gate with both cond and feature fails closed", async () => {
  // The marker grammar cannot express this, but the component is exported and
  // there is no defensible precedence between the two. Both conditions hold
  // individually here, so honoring either one would show the content.
  await render(
    premium,
    <Gate cond="premium" feature="workspace-proxies">
      secret
    </Gate>,
  );
  assert.equal(container.textContent, "");
});
