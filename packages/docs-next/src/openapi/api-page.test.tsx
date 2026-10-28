import assert from "node:assert/strict";
import test from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { Document } from "fumadocs-openapi";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ApiPage } from "./api-page.js";
import { withCodeSamples } from "./code-samples.js";

const STORED_SERVER = "coder-api-server-url";

const document_ = withCodeSamples(
  {
    openapi: "3.0.3",
    info: { title: "Coder API", version: "2.0" },
    servers: [
      {
        url: "{deployment}",
        variables: { deployment: { default: "https://coder.example.com" } },
      },
    ],
    paths: {
      "/api/v2/buildinfo": {
        get: { summary: "Build info", responses: { "200": { description: "OK" } } },
      },
    },
    components: {},
  },
  "/api/v2/buildinfo",
  "get",
);

async function renderPage(): Promise<{ container: HTMLElement; unmount: () => Promise<void> }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <FrameworkProvider
        usePathname={() => "/"}
        useParams={() => ({})}
        useRouter={() => ({ push() {}, refresh() {} })}
      >
        <ApiPage
          document="coder"
          showTitle={false}
          operations={[{ path: "/api/v2/buildinfo", method: "get" }]}
          payload={{ bundled: document_ as Document }}
        />
      </FrameworkProvider>,
    ),
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  return {
    container,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
}

for (const [label, deployment] of [
  ["a leading space and a trailing dot", " http://localhost:3142."],
  ["not a URL at all", "not a url"],
] as const) {
  test(`a stored server URL that is ${label} still renders the samples`, async () => {
    localStorage.setItem(
      STORED_SERVER,
      JSON.stringify({ url: "{deployment}", variables: { deployment } }),
    );
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener("error", onError);
    try {
      const { container, unmount } = await renderPage();
      assert.deepEqual(errors, []);
      const tabs = [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
      for (const name of ["cURL", "JavaScript", "Python", "Go"])
        assert.ok(tabs.includes(name), name);
      assert.equal(localStorage.getItem(STORED_SERVER), null, "the bad value is dropped");
      assert.match(
        container.textContent ?? "",
        / -X GET \\\n {2}"\$CODER_URL\/api\/v2\/buildinfo"/,
      );
      await unmount();
    } finally {
      window.removeEventListener("error", onError);
      localStorage.clear();
    }
  });
}
