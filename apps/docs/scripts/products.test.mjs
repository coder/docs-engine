import assert from "node:assert/strict";
import { test } from "node:test";
import { productMetadata, products, productTitle } from "../lib/products.ts";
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

test("a product page's card names the product's docs as the site and in the image header", () => {
  const image = "https://coder.com/api/dynamic-og?title=Install&badge=Install&header=Coder+Docs";
  const metadata = productMetadata(
    {
      title: "Install",
      openGraph: {
        type: "article",
        title: "Install",
        siteName: "Coder Docs",
        images: [{ url: image, width: 800, height: 400, alt: "Install" }],
      },
      twitter: {
        card: "summary_large_image",
        title: "Install",
        images: [{ url: image, alt: "Install" }],
      },
    },
    "code-server",
  );
  assert.deepEqual(metadata.title, { absolute: "Install | code-server Docs" });
  assert.equal(metadata.openGraph.siteName, "code-server Docs");
  for (const card of [metadata.openGraph.images[0], metadata.twitter.images[0]]) {
    const url = new URL(card.url);
    assert.equal(url.searchParams.get("header"), "code-server Docs");
    assert.equal(url.searchParams.get("title"), "Install");
  }
  assert.equal(metadata.openGraph.images[0].width, 800);
});

test("a product page with no card gets none", () => {
  const metadata = productMetadata({ title: "Install" }, "code-server");
  assert.equal(metadata.openGraph, undefined);
  assert.equal(metadata.twitter, undefined);
});
