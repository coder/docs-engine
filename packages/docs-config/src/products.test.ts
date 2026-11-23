import assert from "node:assert/strict";
import test from "node:test";
import { CODE_SERVER_PRODUCT, CODER_PRODUCT, productForUrl } from "./products.js";

test("a URL under the code-server route belongs to code-server", () => {
  for (const url of [
    "/code-server",
    "/code-server/",
    "/code-server/install",
    "/code-server/install/#debian-ubuntu",
    "/code-server#top",
    "/code-server?q=1",
  ]) {
    assert.equal(productForUrl(url), CODE_SERVER_PRODUCT, url);
  }
});

test("every other URL belongs to Coder", () => {
  for (const url of [
    "/",
    "",
    "/install",
    "/user-guides/workspace-access/code-server/",
    "/code-server-faq/",
    "/v2.38/code-server/",
    "https://code-server.example/",
    "//code-server/",
  ]) {
    assert.equal(productForUrl(url), CODER_PRODUCT, url);
  }
});

test("the products name themselves as their labels say", () => {
  assert.equal(CODER_PRODUCT.label, "Coder");
  assert.equal(CODE_SERVER_PRODUCT.label, "code-server");
  assert.equal(CODE_SERVER_PRODUCT.route, "code-server");
});
