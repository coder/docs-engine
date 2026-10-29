import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
import type { Document } from "fumadocs-openapi";
import { act } from "react";
import { mountClient } from "../../test/dom.js";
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

async function renderPage(
  t: TestContext,
  bundled: Record<string, unknown> = document_,
  path = "/api/v2/buildinfo",
  method: "get" | "post" = "get",
): Promise<HTMLElement> {
  const container = await mountClient(
    t,
    <FrameworkProvider
      usePathname={() => "/"}
      useParams={() => ({})}
      useRouter={() => ({ push() {}, refresh() {} })}
    >
      <ApiPage
        document="coder"
        showTitle={false}
        operations={[{ path, method }]}
        payload={{ bundled: bundled as Document }}
      />
    </FrameworkProvider>,
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
  return container;
}

for (const [label, deployment] of [
  ["a leading space and a trailing dot", " http://localhost:3142."],
  ["not a URL at all", "not a url"],
] as const) {
  test(`a stored server URL that is ${label} still renders the samples`, async (t) => {
    localStorage.setItem(
      STORED_SERVER,
      JSON.stringify({ url: "{deployment}", variables: { deployment } }),
    );
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener("error", onError);
    try {
      const container = await renderPage(t);
      assert.deepEqual(errors, []);
      const tabs = [...container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
      for (const name of ["cURL", "JavaScript", "Python", "Go"])
        assert.ok(tabs.includes(name), name);
      assert.equal(localStorage.getItem(STORED_SERVER), null, "the bad value is dropped");
      assert.match(container.textContent ?? "", / -X GET \\\n\t"\$CODER_URL\/api\/v2\/buildinfo"/);
    } finally {
      window.removeEventListener("error", onError);
      localStorage.clear();
    }
  });
}

const json = (examples: Record<string, unknown>) => ({
  "application/json": {
    examples: Object.fromEntries(
      Object.entries(examples).map(([name, value]) => [name, { summary: name, value }]),
    ),
  },
});

const choices = withCodeSamples(
  {
    openapi: "3.0.3",
    info: { title: "Coder API", version: "2.0" },
    paths: {
      "/api/v2/templates": {
        post: {
          summary: "Create template",
          requestBody: {
            content: json({ Minimal: { name: "a" }, Full: { name: "a", icon: "b" } }),
          },
          responses: {
            "201": { description: "Created", content: json({ New: { id: 1 }, Copied: { id: 2 } }) },
            "409": { description: "Conflict", content: json({ Taken: { message: "taken" } }) },
          },
        },
      },
    },
    components: {},
  },
  "/api/v2/templates",
  "post",
);

test("every select in the example column has a name, and each code region is named by its tab", async (t) => {
  const container = await renderPage(t, choices, "/api/v2/templates", "post");
  const selects = [...container.querySelectorAll('[role="combobox"]')];
  // Each name against the value its select shows, so a reshuffled DOM can't swap two names unnoticed.
  assert.deepEqual(
    selects.map((select) => [select.getAttribute("aria-label"), select.textContent]),
    [
      ["Request example", "Minimal"],
      ["Response status", "201"],
      ["Response example", "New"],
    ],
  );
  const regions = [...container.querySelectorAll('.coder-sample-tabs [role="region"]')];
  assert.deepEqual(
    regions.map((region) => region.getAttribute("aria-label")),
    ["cURL sample", "JavaScript sample", "Python sample", "Go sample"].slice(0, regions.length),
  );
  assert.ok(regions.length > 0);
});
