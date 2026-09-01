import assert from "node:assert/strict";
import { test } from "node:test";

import { divDelta, splitAtClosingDiv } from "./html-delimiters";

test("divDelta counts net <div> nesting from a raw html node", () => {
  assert.equal(divDelta('<div class="tabs">'), 1);
  assert.equal(divDelta("</div>"), -1);
  assert.equal(divDelta("<div><div>"), 2);
  assert.equal(divDelta("</div></div>"), -2);
  assert.equal(divDelta("<div></div>"), 0);
  assert.equal(divDelta("plain text"), 0);
});

test("splitAtClosingDiv cuts at the </div> that closes the block and drops it", () => {
  // Depth 1 entering: the sole </div> closes the block; content before it stays.
  assert.deepEqual(splitAtClosingDiv("<table></table>\n</div>", 1), {
    before: "<table></table>\n",
    after: "",
    closed: true,
  });
  // Content after the closing </div> is returned as a trailing sibling.
  assert.deepEqual(splitAtClosingDiv("</div>after", 1), {
    before: "",
    after: "after",
    closed: true,
  });
  // Depth 2 entering: the first </div> only drops to 1; the second one closes it.
  assert.deepEqual(splitAtClosingDiv("</div></div>", 2), {
    before: "</div>",
    after: "",
    closed: true,
  });
  // No balancing tag in this value: everything stays and `closed` is false.
  assert.deepEqual(splitAtClosingDiv("<div>only opens", 1), {
    before: "<div>only opens",
    after: "",
    closed: false,
  });
});
