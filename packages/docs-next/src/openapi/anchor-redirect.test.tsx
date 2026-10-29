import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ReactNode } from "react";
import { mountClient, typeInto } from "../../test/dom.js";
import { AnchorRedirect } from "./anchor-redirect.js";
import { SchemaTables } from "./schemas.js";

const PAGE = "/reference/api/schemas/";
// A same-page target, so jsdom follows the redirect as a fragment navigation.
const TARGET = `${PAGE}#redirected`;
const targets = { codersdkuser: TARGET };

function mount(t: TestContext, url: string, node: ReactNode): Promise<HTMLElement> {
  window.history.replaceState(null, "", url);
  return mountClient(t, node);
}

// jsdom reports a navigation away from the document, which it doesn't implement, through console.error.
function navigationsAway(t: TestContext) {
  const error = t.mock.method(console, "error", () => {});
  return () =>
    error.mock.calls.filter((call) => String(call.arguments[0]).includes("navigation")).length;
}

test("a hash that arrives after the page loaded, with a filter typed, still redirects", async (t) => {
  const container = await mount(
    t,
    PAGE,
    <>
      <SchemaTables
        rows={[{ name: "codersdk.User" }, { name: "agentsdk.Manifest" }]}
        hrefFor={() => undefined}
      />
      <AnchorRedirect targets={targets} />
    </>,
  );
  const input = container.querySelector("input");
  assert.ok(input);
  await typeInto(input, "user");
  assert.equal(container.querySelector('[aria-live="polite"]')?.textContent, "1 of 2 schemas");
  assert.equal(window.location.hash, "");
  window.location.hash = "codersdkuser";
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  assert.equal(window.location.hash, "#redirected");
});

test("a malformed hash such as #% is ignored instead of taking the page down", async (t) => {
  const container = await mount(
    t,
    `${PAGE}#%`,
    <>
      <p data-still-here>Schemas</p>
      <AnchorRedirect targets={targets} />
    </>,
  );
  assert.ok(container.querySelector("[data-still-here]"));
  assert.equal(window.location.hash, "#%");
});

test("an inherited key such as #constructor is not a target", async (t) => {
  const navigations = navigationsAway(t);
  await mount(t, `${PAGE}#constructor`, <AnchorRedirect targets={targets} />);
  window.location.hash = "toString";
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  assert.equal(navigations(), 0);
  assert.equal(window.location.pathname, PAGE);
});
