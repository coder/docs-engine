import assert from "node:assert/strict";
import { test } from "node:test";
import { IMAGE_EXTENSIONS } from "@coder/docs-config";
import { ARCHIVE_EXTENSIONS, contentTypeFor } from "./content-types.js";

test("content types follow the extension, with the search index as JSON", () => {
  assert.equal(contentTypeFor("admin/index.html"), "text/html; charset=utf-8");
  assert.equal(contentTypeFor("beta-docs/v2.36/api/search"), "application/json; charset=utf-8");
  assert.equal(contentTypeFor("_next/static/chunks/a.js"), "text/javascript; charset=utf-8");
  assert.equal(contentTypeFor("images/logo.svg"), "image/svg+xml");
  assert.equal(contentTypeFor("fonts/x.woff2"), "font/woff2");
  assert.equal(contentTypeFor("images/hero.avif"), "image/avif");
  // Every extension the sync ships as a video has a video type: an
  // octet-stream video does not play in Safari.
  assert.equal(contentTypeFor("images/templates/open-in-coder.mp4"), "video/mp4");
  assert.equal(contentTypeFor("images/x.webm"), "video/webm");
  assert.equal(contentTypeFor("images/x.MOV"), "video/quicktime");
  assert.equal(
    contentTypeFor("_next/static/semantic-search/vectors.0123.i8"),
    "application/octet-stream",
  );
  assert.equal(contentTypeFor("weird.bin"), "application/octet-stream");
});

test("archive extensions are lowercase and dot-prefixed, and leave out what no export holds", () => {
  for (const extension of ARCHIVE_EXTENSIONS) {
    assert.equal(extension, extension.toLowerCase());
    assert.ok(extension.startsWith("."));
  }
  assert.ok(ARCHIVE_EXTENSIONS.has(".i8"));
  for (const extension of [".php", ".sql", ".env", ".bak", ".zip", ".sh", ".map"]) {
    assert.equal(ARCHIVE_EXTENSIONS.has(extension), false, extension);
    assert.equal(contentTypeFor(`x${extension}`), "application/octet-stream");
  }
});

test("every corpus media extension the sync ships has a type", () => {
  for (const extension of IMAGE_EXTENSIONS) {
    assert.ok(ARCHIVE_EXTENSIONS.has(extension), extension);
  }
});
