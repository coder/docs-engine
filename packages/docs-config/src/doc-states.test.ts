import assert from "node:assert/strict";
import test from "node:test";
import { DOC_STATES, DOC_STATE_IDS, DOC_STATE_ROUTES, isDocState } from "./doc-states.js";

test("DOC_STATES carries the classic site's label, tone, and link for every manifest value", () => {
  assert.deepEqual(DOC_STATES.premium, { label: "Premium", tone: "purple", link: "licensing" });
  assert.deepEqual(DOC_STATES.beta, { label: "Beta", tone: "sky", link: "feature-stages" });
  assert.deepEqual(DOC_STATES["early access"], {
    label: "Early Access",
    shortLabel: "EA",
    tone: "orange",
    link: "feature-stages",
  });
  assert.deepEqual(DOC_STATES.alpha, { label: "Alpha", tone: "orange", link: "feature-stages" });
  assert.deepEqual(DOC_STATES.experimental, {
    label: "Experimental",
    tone: "orange",
    link: "feature-stages",
  });
  assert.deepEqual(DOC_STATES.deprecated, { label: "Deprecated", tone: "red" });
  assert.deepEqual(DOC_STATES.enterprise, { label: "Enterprise", tone: "teal", link: "licensing" });
  assert.deepEqual(DOC_STATES["ai governance add-on"], {
    label: "AI Governance Add-On",
    tone: "purple",
    link: "licensing",
  });
});

test("early_access is an alias of early access", () => {
  assert.equal(DOC_STATES.early_access, DOC_STATES["early access"]);
});

test("DOC_STATE_IDS lists every key once, in the map's order", () => {
  assert.deepEqual([...DOC_STATE_IDS], Object.keys(DOC_STATES));
  assert.equal(new Set(DOC_STATE_IDS).size, DOC_STATE_IDS.length);
});

test("isDocState accepts the manifest values and nothing else", () => {
  for (const id of DOC_STATE_IDS) assert.equal(isDocState(id), true, id);
  assert.equal(isDocState("Premium"), false);
  assert.equal(isDocState("premium "), false);
  assert.equal(isDocState(""), false);
  assert.equal(isDocState(undefined), false);
  assert.equal(isDocState(null), false);
  assert.equal(isDocState(["premium"]), false);
});

test("DOC_STATE_ROUTES names the corpus pages the links point at, without a leading slash", () => {
  assert.deepEqual(DOC_STATE_ROUTES, {
    "feature-stages": "install/releases/feature-stages",
    licensing: "admin/licensing",
  });
});
