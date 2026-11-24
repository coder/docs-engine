import assert from "node:assert/strict";
import test from "node:test";
import { renderToFragment } from "../../test/dom.js";
import { SamplesNote, SetupHrefProvider } from "./samples-note.js";

test("the note names both variables and links to the setup section it is given", () => {
  const note = renderToFragment(
    <SetupHrefProvider href="/beta-docs/reference/api/#set-up-your-environment">
      <SamplesNote />
    </SetupHrefProvider>,
  );
  assert.deepEqual(
    [...note.querySelectorAll("code")].map((code) => code.textContent),
    ["CODER_URL", "CODER_SESSION_TOKEN"],
  );
  assert.equal(
    note.querySelector("a")?.getAttribute("href"),
    "/beta-docs/reference/api/#set-up-your-environment",
  );
  assert.doesNotMatch(note.textContent ?? "", /coder login|v2\.31/);
});

test("without a setup link the note has no link", () => {
  const note = renderToFragment(<SamplesNote />);
  assert.equal(note.querySelector("a"), null);
  assert.match(note.textContent ?? "", /CODER_SESSION_TOKEN\.$/);
});
