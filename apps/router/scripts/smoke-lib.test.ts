import assert from "node:assert/strict";
import { test } from "node:test";
import { isDocsNotFoundPage } from "./smoke-lib.mjs";

const shell =
  '<!doctype html><html><body><div data-not-found=""><h1 class="x">Page not found</h1></div></body></html>';

test("isDocsNotFoundPage accepts the docs shell's not-found page", () => {
  assert.equal(isDocsNotFoundPage(shell), true);
});

test("isDocsNotFoundPage rejects the router's plain not-found page", () => {
  assert.equal(
    isDocsNotFoundPage("<h1>Version not found</h1>\n<p>This version is not published.</p>"),
    false,
  );
});

test("isDocsNotFoundPage needs the markup, not the words in a script or comment", () => {
  const lookalike =
    "<!doctype html><html><body><h1>Welcome</h1><!-- data-not-found -->" +
    '<script>self.__next_f.push([1,"{\\"data-not-found\\":\\"\\",\\"children\\":\\"Page not found\\"}"])</script>' +
    "</body></html>";
  assert.equal(isDocsNotFoundPage(lookalike), false);
});
