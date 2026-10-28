import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { AnchorRedirect } from "./anchor-redirect.js";

// A same-page target, so jsdom follows the redirect as a fragment navigation.
const TARGET = "/reference/api/schemas/#redirected";

test("a hash that arrives after the page loaded, with a filter typed, still redirects", async () => {
  window.history.replaceState(null, "", "/reference/api/schemas/");
  const container = document.createElement("div");
  const input = container.appendChild(document.createElement("input"));
  input.type = "search";
  input.value = "user";
  document.body.appendChild(container);
  const root = createRoot(container.appendChild(document.createElement("div")));
  await act(async () => root.render(<AnchorRedirect targets={{ codersdkuser: TARGET }} />));
  assert.equal(window.location.hash, "");
  window.location.hash = "codersdkuser";
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  assert.equal(window.location.hash, "#redirected");
  await act(async () => root.unmount());
  container.remove();
});
