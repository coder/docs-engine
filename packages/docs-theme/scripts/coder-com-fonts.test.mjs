import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import postcss from "postcss";

const parse = async (file) =>
  postcss.parse(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8"));

const fonts = await parse("coder-com-fonts.css");

// The files coder.com declares for its own pages, which it keeps at these names.
const CODER_COM_FONTS = new Set([
  "https://coder.com/fonts/LayGrotesk-Regular.woff2",
  "https://coder.com/fonts/LayGrotesk-Medium.woff2",
  "https://coder.com/fonts/FTSystemMono-Light.woff2",
  "https://coder.com/fonts/FTSystemMono-Medium.woff2",
]);

test("every coder.com face loads from a file coder.com serves", () => {
  const urls = [];
  fonts.walkAtRules("font-face", (rule) => {
    rule.walkDecls("src", (decl) => {
      for (const match of decl.value.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) {
        urls.push(match[1]);
      }
    });
  });
  assert.ok(urls.length > 0, "the file declares at least one face");
  for (const url of urls) {
    assert.ok(CODER_COM_FONTS.has(url), `${url} is one of coder.com's font files`);
  }
});

test("the stacks put coder.com's faces first and keep Geist behind them", () => {
  const stacks = {};
  fonts.walkRules(":root", (rule) => {
    rule.walkDecls(/^--font-/, (decl) => {
      stacks[decl.prop] = decl.value;
    });
  });
  assert.match(stacks["--font-sans"], /^"LayGrotesk", "LayGrotesk Fallback", "Geist Variable",/);
  assert.match(stacks["--font-mono"], /^"FT System Mono", "Geist Mono Variable",/);
});

test("text never asks for a weight the faces lack: no face above Medium, and the root turns synthesis off", () => {
  fonts.walkAtRules("font-face", (rule) => {
    rule.walkDecls("font-weight", (decl) => {
      assert.ok(Number(decl.value) <= 500, `a face declares weight ${decl.value}`);
    });
  });
  const synthesis = [];
  fonts.walkRules(":root", (rule) => {
    rule.walkDecls("font-synthesis-weight", (decl) => synthesis.push(decl.value));
  });
  assert.deepEqual(synthesis, ["none"], "the property inherits, so 600 and 700 resolve to Medium");
});

test("the default theme stays on Geist", async () => {
  for (const file of ["index.css", "brand.css"]) {
    const root = await parse(file);
    root.walkDecls((decl) => {
      assert.doesNotMatch(decl.value, /LayGrotesk|FT System Mono/, `${file}: ${decl.prop}`);
    });
    root.walkAtRules("import", (rule) => {
      assert.doesNotMatch(rule.params, /coder-com-fonts/, `${file} imports the coder.com fonts`);
    });
  }
});
