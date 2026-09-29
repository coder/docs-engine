import assert from "node:assert/strict";
import { test } from "node:test";

import { type HastNode, rehypeImageSize } from "./rehype-image-size.js";

const img = (properties: Record<string, unknown>): HastNode => ({
  type: "element",
  tagName: "img",
  properties,
  children: [],
});

const sizes = {
  "/images/hero.png": { width: 1600, height: 900 },
  "/images/with space.png": { width: 200, height: 100 },
};

function run(node: HastNode): Record<string, unknown> {
  const tree: HastNode = {
    type: "root",
    children: [{ type: "element", tagName: "p", children: [node] }],
  };
  rehypeImageSize({ sizes })(tree);
  return node.properties ?? {};
}

test("an image with no dimensions gets its intrinsic width and height", () => {
  const props = run(img({ src: "/images/hero.png", alt: "hero" }));
  assert.equal(props.width, 1600);
  assert.equal(props.height, 900);
});

test("a percent-encoded source resolves to its decoded path", () => {
  const props = run(img({ src: "/images/with%20space.png" }));
  assert.equal(props.width, 200);
  assert.equal(props.height, 100);
});

test("an author-set width keeps its value and gains a proportional height", () => {
  const props = run(img({ src: "/images/hero.png", width: 400 }));
  assert.equal(props.width, 400);
  assert.equal(props.height, 225);
});

test("an author-set height as a string gains a proportional width", () => {
  const props = run(img({ src: "/images/hero.png", height: "90" }));
  assert.equal(props.width, 160);
  assert.equal(props.height, "90");
});

test("an image with both dimensions set is left alone", () => {
  const props = run(img({ src: "/images/hero.png", width: 10, height: 10 }));
  assert.equal(props.width, 10);
  assert.equal(props.height, 10);
});

test("a non-numeric author width is left alone", () => {
  const props = run(img({ src: "/images/hero.png", width: "50%" }));
  assert.equal(props.width, "50%");
  assert.equal(props.height, undefined);
});

test("an unknown, remote, or missing source is left alone", () => {
  for (const src of [
    "/images/missing.png",
    "https://example.com/images/hero.png",
    "//cdn/images/hero.png",
    undefined,
  ]) {
    const props = run(img({ src }));
    assert.equal(props.width, undefined, String(src));
    assert.equal(props.height, undefined, String(src));
  }
});

test("a source with a query string or fragment still resolves", () => {
  const props = run(img({ src: "/images/hero.png?v=2#x" }));
  assert.equal(props.width, 1600);
});

test("no sizes is a no-op", () => {
  const node = img({ src: "/images/hero.png" });
  rehypeImageSize()({ type: "root", children: [node] });
  assert.equal(node.properties?.width, undefined);
});
