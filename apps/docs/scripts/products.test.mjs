import assert from "node:assert/strict";
import { test } from "node:test";
import { products, productTitle } from "../lib/products.ts";
import { CODE_SERVER_ROUTE } from "./code-server-source.mjs";

test("the code-server product root is the folder the sync writes", () => {
  assert.ok(products.some((product) => product.route === CODE_SERVER_ROUTE));
});

test("a product page's title names the product's docs, not Coder's", () => {
  assert.deepEqual(productTitle("Install", "code-server"), {
    absolute: "Install | code-server Docs",
  });
  assert.deepEqual(productTitle(undefined, "code-server"), { absolute: "code-server Docs" });
});

test("a page's own absolute title, such as an SEO title, keeps its value without the product suffix", () => {
  assert.deepEqual(
    productTitle({ absolute: "Install code-server: OS Instructions for VS Code" }, "code-server"),
    { absolute: "Install code-server: OS Instructions for VS Code" },
  );
});
