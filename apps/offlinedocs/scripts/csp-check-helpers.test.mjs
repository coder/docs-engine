import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkScript,
  extractScripts,
  isJavaScriptScriptType,
  isSameOriginSrc,
  parseCsp,
  scriptHash,
} from "./csp-check-helpers.mjs";

test("parseCsp splits a header value into a directive -> token map", () => {
  const directives = parseCsp(
    "script-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'self'",
  );
  assert.deepEqual(directives["script-src"], ["'self'", "'unsafe-inline'"]);
  assert.deepEqual(directives["object-src"], ["'none'"]);
  assert.deepEqual(directives["frame-ancestors"], ["'self'"]);
});

test("parseCsp ignores stray whitespace and empty directives", () => {
  const directives = parseCsp("  script-src 'self' ;  ; base-uri 'self'  ");
  assert.deepEqual(directives["script-src"], ["'self'"]);
  assert.deepEqual(directives["base-uri"], ["'self'"]);
});

test("extractScripts finds an inline script body and a src script separately", () => {
  const html = `<html><head>
    <script src="/_next/static/chunks/a.js"></script>
    <script>(self.__next_f=self.__next_f||[]).push([0])</script>
  </head></html>`;
  const scripts = extractScripts(html);
  assert.deepEqual(scripts, [
    { type: "src", src: "/_next/static/chunks/a.js" },
    { type: "inline", body: "(self.__next_f=self.__next_f||[]).push([0])" },
  ]);
});

test("extractScripts accepts the end-tag spellings a browser accepts", () => {
  assert.deepEqual(extractScripts("<script>a()</script >"), [{ type: "inline", body: "a()" }]);
  assert.deepEqual(extractScripts("<script>b()</SCRIPT\n foo>"), [{ type: "inline", body: "b()" }]);
  assert.deepEqual(extractScripts("<script>c()</scripts></script>"), [
    { type: "inline", body: "c()</scripts>" },
  ]);
});

test("extractScripts captures the exact inline body, including whitespace, for hashing", () => {
  const html = "<script>\n  const x = 1;\n</script>";
  const scripts = extractScripts(html);
  assert.equal(scripts[0].body, "\n  const x = 1;\n");
});

test("extractScripts accepts single-quoted src attributes", () => {
  const html = "<script src='/a.js'></script>";
  assert.deepEqual(extractScripts(html), [{ type: "src", src: "/a.js" }]);
});

test("extractScripts finds a src script that is never closed", () => {
  assert.deepEqual(extractScripts('<html><body><script src="https://evil.example/x.js">'), [
    { type: "src", src: "https://evil.example/x.js" },
  ]);
});

test("extractScripts finds an unclosed inline script to the end of the document", () => {
  assert.deepEqual(extractScripts("<p>hi</p><script>run()"), [{ type: "inline", body: "run()" }]);
});

test("extractScripts ignores script text inside a comment and a textarea", () => {
  const html =
    '<!-- <script src="//evil.example/x.js"></script> --><textarea><script>a()</script></textarea>';
  assert.deepEqual(extractScripts(html), []);
});

test("extractScripts finds scripts inside template content, nested templates included", () => {
  const html =
    '<template><script src="https://evil.example/t.js"></script>' +
    "<template><script>nested()</script></template></template><script>after()</script>";
  assert.deepEqual(extractScripts(html), [
    { type: "src", src: "https://evil.example/t.js" },
    { type: "inline", body: "nested()" },
    { type: "inline", body: "after()" },
  ]);
});

test("extractScripts reads an SVG script's href and xlink:href as its src", () => {
  const html =
    '<svg><script href="https://evil.example/x.js"></script>' +
    '<script xlink:href="https://evil.example/y.js"></script><script>inline()</script></svg>';
  assert.deepEqual(extractScripts(html), [
    { type: "src", src: "https://evil.example/x.js" },
    { type: "src", src: "https://evil.example/y.js" },
    { type: "inline", body: "inline()" },
  ]);
});

test("extractScripts reads an unquoted src and the first of a repeated attribute", () => {
  assert.deepEqual(extractScripts("<script src=/a.js src=//evil.example/b.js></script>"), [
    { type: "src", src: "/a.js" },
  ]);
});

test("extractScripts returns nothing for HTML with no script tags", () => {
  assert.deepEqual(extractScripts("<html><body>hi</body></html>"), []);
});

test("extractScripts skips a script type=application/json data block", () => {
  assert.deepEqual(extractScripts('<script type="application/json">{"a":1}</script>'), []);
});

test("extractScripts skips a script type=application/ld+json data block", () => {
  assert.deepEqual(
    extractScripts('<script type="application/ld+json">{"@type":"Thing"}</script>'),
    [],
  );
});

test("extractScripts skips a script type=importmap data block", () => {
  assert.deepEqual(extractScripts('<script type="importmap">{"imports":{}}</script>'), []);
});

test("extractScripts counts a script type=module", () => {
  assert.deepEqual(extractScripts('<script type="module">import "./a.js";</script>'), [
    { type: "inline", body: 'import "./a.js";' },
  ]);
});

test("extractScripts counts a script type=text/javascript", () => {
  assert.deepEqual(extractScripts('<script type="text/javascript">doThing();</script>'), [
    { type: "inline", body: "doThing();" },
  ]);
});

test("extractScripts counts a script type in mixed case", () => {
  assert.deepEqual(extractScripts('<script type="Text/JavaScript">doThing();</script>'), [
    { type: "inline", body: "doThing();" },
  ]);
});

test("isJavaScriptScriptType treats no type, empty type, and module as JavaScript", () => {
  assert.equal(isJavaScriptScriptType(undefined), true);
  assert.equal(isJavaScriptScriptType(""), true);
  assert.equal(isJavaScriptScriptType("module"), true);
});

test("isJavaScriptScriptType rejects data-block types", () => {
  assert.equal(isJavaScriptScriptType("application/json"), false);
  assert.equal(isJavaScriptScriptType("application/ld+json"), false);
  assert.equal(isJavaScriptScriptType("importmap"), false);
  assert.equal(isJavaScriptScriptType("speculationrules"), false);
});

test("scriptHash is the base64 SHA-256 of the exact text, single-quoted for CSP", () => {
  // Known vector: printf '%s' "alert(1)" | openssl dgst -sha256 -binary | openssl base64
  assert.equal(scriptHash("alert(1)"), "'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='");
});

test("scriptHash does not trim or normalize the body", () => {
  assert.notEqual(scriptHash("x"), scriptHash(" x "));
  assert.notEqual(scriptHash("x\n"), scriptHash("x"));
});

test("isSameOriginSrc accepts root-relative and relative paths", () => {
  assert.equal(isSameOriginSrc("/_next/static/chunks/a.js"), true);
  assert.equal(isSameOriginSrc("chunks/a.js"), true);
});

test("isSameOriginSrc rejects absolute and scheme-relative URLs", () => {
  assert.equal(isSameOriginSrc("https://evil.example/a.js"), false);
  assert.equal(isSameOriginSrc("//evil.example/a.js"), false);
  assert.equal(isSameOriginSrc("http://evil.example/a.js"), false);
});

test("checkScript allows a same-origin src under 'self'", () => {
  const result = checkScript({ type: "src", src: "/_next/static/chunks/a.js" }, ["'self'"]);
  assert.deepEqual(result, { ok: true });
});

test("checkScript rejects an off-origin src not covered by 'self' or an explicit source", () => {
  const result = checkScript({ type: "src", src: "https://evil.example/a.js" }, ["'self'"]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /evil\.example/);
});

test("checkScript allows an explicitly listed off-origin src", () => {
  const result = checkScript({ type: "src", src: "https://cdn.example/a.js" }, [
    "'self'",
    "https://cdn.example/a.js",
  ]);
  assert.deepEqual(result, { ok: true });
});

test("checkScript allows any inline script under 'unsafe-inline'", () => {
  const result = checkScript({ type: "inline", body: "whatever();" }, [
    "'self'",
    "'unsafe-inline'",
  ]);
  assert.deepEqual(result, { ok: true });
});

test("checkScript allows an inline script whose hash is listed", () => {
  const hash = scriptHash("alert(1)");
  const result = checkScript({ type: "inline", body: "alert(1)" }, ["'self'", hash]);
  assert.deepEqual(result, { ok: true });
});

test("checkScript rejects an inline script covered by neither 'unsafe-inline' nor a hash", () => {
  const result = checkScript({ type: "inline", body: "alert(1)" }, ["'self'"]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /sha256-/);
});
