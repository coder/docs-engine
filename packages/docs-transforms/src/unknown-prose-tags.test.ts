import assert from "node:assert/strict";
import { test } from "node:test";

import { findUnknownProseTags } from "./unknown-prose-tags.js";

// code-server docs/termux.md and docs/guide.md, with the backticks an author could drop.
test("a placeholder written in prose is reported at its line with its name", () => {
  const content = [
    "To create a new user follow these simple steps -",
    "",
    "1. Create a new user by running useradd <username> -m.",
    "2. Change the password by running passwd <username>.",
    "",
    "At this point, you should be able to access code-server via",
    "https://<your-instance-ip>.",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), [
    { line: 3, tag: "username" },
    { line: 4, tag: "username" },
    { line: 7, tag: "your-instance-ip" },
  ]);
});

test("placeholders in inline and fenced code are not reported", () => {
  const content = [
    "1. Create a new user by running `useradd <username> -m`.",
    "",
    "At this point, you should be able to access code-server via",
    "`https://<your-instance-ip>`.",
    "",
    "### Stripping `/proxy/<port>` from the request path",
    "",
    "```bash",
    "ssh -N -L 8080:127.0.0.1:8080 [user]@<instance-ip>",
    "```",
    "",
    "    code-server --proxy-domain <domain>",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), []);
});

test("HTML comments and autolinks are not reported", () => {
  const content = [
    "<!-- set <port> before publishing -->",
    "",
    "Read <https://coder.com/docs> or write to <security@coder.com>.",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), []);
});

// coder/coder docs markup: elements the sanitizer keeps, and known HTML it drops.
test("HTML elements are not reported, whether the sanitizer keeps them or not", () => {
  const content = [
    '<div class="tabs">',
    "",
    "## Linux",
    "",
    "<details><summary>Expand</summary>",
    "",
    "Line one<br>line two.",
    "",
    "</details>",
    "",
    "</div>",
    "",
    '<img src="../images/logo.svg" alt="Coder logo" width="400">',
    "",
    "<small>",
    "",
    "Model names are trademarks of their owners.",
    "",
    "</small>",
    "",
    "<table><caption>Ports</caption><tr><td>22</td></tr></table>",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), []);
});

test("components the engine maps are not reported, matched by their exact name", () => {
  const content = [
    "<children></children>",
    "",
    "<Tabs>",
    "",
    "Body.",
    "",
    "</Tabs>",
    "",
    "Pick a <tabs> value.",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), [{ line: 9, tag: "tabs" }]);
});

test("a placeholder inside an HTML block is reported at its own line", () => {
  const content = [
    "Intro.",
    "",
    "<div>",
    "<p>Listen on port <port> of",
    "<your-domain>.</p>",
    "</div>",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), [
    { line: 4, tag: "port" },
    { line: 5, tag: "your-domain" },
  ]);
});

// coder/coder v2.39.0 docs/tutorials/index.md: CommonMark parses no autolink inside an HTML block.
test("an autolink inside an HTML block is reported, since the sanitizer deletes it there", () => {
  const content = [
    "Here you can find a list of employee-written guides on Coder.",
    "",
    "<children>",
    "  This page is rendered on <https://coder.com/docs/tutorials>. Refer to the other documents in the `docs/tutorials/` directory for specific employee-written guides.",
    "</children>",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), [{ line: 4, tag: "https" }]);
});

// coder/coder v2.34 docs/user-guides/workspace-access/antigravity.md.
test("a misspelt element is reported", () => {
  const content = "   (<kdb>Ctrl</kdb>+<kdb>Shift</kdb>+<kdb>P</kdb>) and search for `vsix`.";
  assert.deepEqual(findUnknownProseTags(content), [
    { line: 1, tag: "kdb" },
    { line: 1, tag: "kdb" },
    { line: 1, tag: "kdb" },
  ]);
});

test("placeholders inside lists and blockquotes are reported", () => {
  const content = ["> Replace <PORT> first.", "", "- Then visit <host>."].join("\n");
  assert.deepEqual(findUnknownProseTags(content), [
    { line: 1, tag: "PORT" },
    { line: 3, tag: "host" },
  ]);
});

test("inline SVG is reported once by its svg root, not by its children", () => {
  const content = ["A <svg><rect></rect></svg> b.", "", "C <svg><title>t</title></svg> d."].join(
    "\n",
  );
  assert.deepEqual(findUnknownProseTags(content), [
    { line: 1, tag: "svg" },
    { line: 3, tag: "svg" },
  ]);
});

test("an empty svg is reported", () => {
  assert.deepEqual(findUnknownProseTags("A <svg></svg> b."), [{ line: 1, tag: "svg" }]);
});

test("MathML is reported once by its math root", () => {
  assert.deepEqual(findUnknownProseTags("Let <math><mi>x</mi></math> be."), [
    { line: 1, tag: "math" },
  ]);
});

test("an svg split across HTML blocks is reported once, with nothing inside it", () => {
  const content = [
    "<svg>",
    "",
    "<rect/>",
    "",
    "Pick a <port>.",
    "",
    "</svg>",
    "",
    "Then <host>.",
  ].join("\n");
  assert.deepEqual(findUnknownProseTags(content), [
    { line: 1, tag: "svg" },
    { line: 9, tag: "host" },
  ]);
});
