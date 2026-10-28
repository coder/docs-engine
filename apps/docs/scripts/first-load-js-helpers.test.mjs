import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkFile, firstLoadScripts, forbiddenIn } from "./first-load-js-helpers.mjs";
import { documentOf } from "./html-dom.mjs";

// The head of a fixture page as the static export writes it.
const PAGE = `<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/>
<link rel="stylesheet" href="/_next/static/chunks/0w2kq3x6z7ab1.css" data-precedence="next"/>
<link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/0urafufr4nnwt.js"/>
<script src="/_next/static/chunks/0urafufr4nnwt.js" async=""></script>
<script src="/_next/static/chunks/turbopack-2c3mg3r-05n1w.js" async=""></script>
<script src="/_next/static/chunks/03~yq9q893hmn.js" noModule=""></script>
</head><body><script>self.__next_f=self.__next_f||[]</script></body></html>`;

test("firstLoadScripts lists every external script and no inline one", () => {
  assert.deepEqual(firstLoadScripts(documentOf(PAGE)), [
    "/_next/static/chunks/0urafufr4nnwt.js",
    "/_next/static/chunks/turbopack-2c3mg3r-05n1w.js",
    "/_next/static/chunks/03~yq9q893hmn.js",
  ]);
});

test("chunkFile maps a script src to its file in the export, under any base path", () => {
  assert.equal(
    chunkFile("/_next/static/chunks/0urafufr4nnwt.js"),
    "_next/static/chunks/0urafufr4nnwt.js",
  );
  assert.equal(
    chunkFile("/beta-docs/@main/_next/static/chunks/a%7Eb.js?dpl=dpl_123"),
    "_next/static/chunks/a~b.js",
  );
});

test("chunkFile refuses a script it cannot read from the export", () => {
  assert.throws(() => chunkFile("/brand/analytics.js"), /unexpected script src/);
  assert.throws(() => chunkFile("/_next/static/media/font.woff2"), /unexpected script src/);
});

test("forbiddenIn finds zod in a minified chunk", () => {
  const zod = `nm=eJ("$ZodError",nh),ng=eJ("$ZodError",nh,void 0,{Parent:Error});function E(e){return $(e._zod.def)??e._zod.def.shape}`;
  assert.deepEqual(forbiddenIn(zod), ["zod"]);
  assert.deepEqual(forbiddenIn(`function E(e){return e._zod.def}`), ["zod"]);
});

test("forbiddenIn passes a chunk without zod", () => {
  const react = `"use strict";var r=Symbol.for("react.transitional.element");function zodiac(e){return e.zodiac}`;
  assert.deepEqual(forbiddenIn(react), []);
});
