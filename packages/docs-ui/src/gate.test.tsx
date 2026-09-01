import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { DocsRenderContext } from "@coder/docs-config";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DocsContextProvider, Gate, Var, type DocsContextSource } from "./docs-context";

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
    {
      fetch: () => Promise.resolve({ license: "enterprise" } as unknown as DocsRenderContext),
      refreshKey: "malformed",
    },
    <Gate cond="premium">secret</Gate>,
  );
  assert.equal(container.textContent, "");
});

test("an inline fetcher is not refetched on every re-render", async () => {
  // Callers write `context={{ fetch: ... }}`, a fresh object (and a fresh
  // closure) each render. Keying the effect on that identity would put the
  // deployment API in a request loop.
  let calls = 0;
  const children = <Gate cond="premium">secret</Gate>;
  for (let i = 0; i < 3; i++) {
    await render(
      {
        fetch: () => {
          calls++;
          return Promise.resolve(premium);
        },
      },
      children,
    );
  }
  assert.equal(calls, 1);
  assert.equal(container.textContent, "secret");
});

test("a refreshKey change closes gates until the new context resolves", async () => {
  let release: (ctx: DocsRenderContext) => void = () => {};
  await render(
    { fetch: () => Promise.resolve(premium), refreshKey: "deployment-a" },
    <Gate cond="premium">secret</Gate>,
  );
  assert.equal(container.textContent, "secret");

  await render(
    {
      fetch: () =>
        new Promise<DocsRenderContext>((resolve) => {
          release = resolve;
        }),
      refreshKey: "deployment-b",
    },
    <Gate cond="premium">secret</Gate>,
  );
  // The previous deployment's context must not keep the gate open here.
  assert.equal(container.textContent, "");

  await act(async () => {
    release({ license: "oss", features: {}, vars: {} });
  });
  assert.equal(container.textContent, "");
});

test("a gate with both cond and feature fails closed", async () => {
  // The marker grammar cannot express this, but the component is exported and
  // there is no defensible precedence between the two.
  await render(
    premium,
    <Gate cond="premium" feature="workspace-proxies">
      secret
    </Gate>,
  );
  assert.equal(container.textContent, "");
});
