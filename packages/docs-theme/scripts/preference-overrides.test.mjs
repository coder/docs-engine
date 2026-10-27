import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import postcss from "postcss";

// Each user-preference media query and the <html> attributes that override it.
const PREFERENCES = [
  {
    media: "(prefers-contrast: more)",
    feature: "prefers-contrast",
    inMedia: ':root:not([data-contrast="standard"])',
    forced: ':root[data-contrast="more"]',
  },
  {
    media: "(prefers-reduced-motion: reduce)",
    feature: "prefers-reduced-motion",
    inMedia: ':root:not([data-motion="full"])',
    forced: ':root[data-motion="reduced"]',
  },
];

const FILES = ["brand.css", "index.css"];

const sheets = await Promise.all(
  FILES.map(async (file) => ({
    file,
    root: postcss.parse(await readFile(new URL(`../src/${file}`, import.meta.url), "utf8")),
  })),
);

const declarations = (rule) =>
  rule.nodes
    .filter((n) => n.type === "decl")
    .map((d) => `${d.prop}:${d.value}${d.important ? "!" : ""}`);

// Oxfmt wraps a long selector, indenting it to its depth, so compare selectors with whitespace collapsed.
const selectorsOf = (rule) => rule.selectors.map((s) => s.replace(/\s+/g, " "));

const withPrefix = (selectors, from, to) =>
  selectors.map((selector) => {
    assert.ok(selector.startsWith(from), `${selector} must start with ${from}`);
    return to + selector.slice(from.length);
  });

function topLevelRules(root) {
  return root.nodes.filter((n) => n.type === "rule");
}

function preferenceMedia(root, feature) {
  const found = [];
  root.walkAtRules("media", (atRule) => {
    if (atRule.params.includes(feature)) found.push(atRule);
  });
  return found;
}

for (const pref of PREFERENCES) {
  test(`every ${pref.feature} rule is scoped to "follow the system" and has a forced twin`, () => {
    let checked = 0;
    for (const { file, root } of sheets) {
      const forcedRules = topLevelRules(root);
      for (const atRule of preferenceMedia(root, pref.feature)) {
        assert.equal(atRule.params, pref.media, `${file}: only ${pref.media} is supported`);
        assert.equal(atRule.parent, root, `${file}: ${pref.media} must be top level`);
        for (const rule of atRule.nodes) {
          if (rule.type === "comment") continue;
          assert.equal(rule.type, "rule", `${file}: ${pref.media} may hold only rules`);
          const forcedSelectors = withPrefix(selectorsOf(rule), pref.inMedia, pref.forced);
          const twin = forcedRules.find(
            (r) => selectorsOf(r).join(",") === forcedSelectors.join(","),
          );
          assert.ok(twin, `${file}: no ${forcedSelectors.join(", ")} rule for ${rule.selector}`);
          assert.deepEqual(declarations(twin), declarations(rule), `${file}: ${twin.selector}`);
          checked++;
        }
      }
    }
    assert.ok(checked > 0, `expected at least one ${pref.feature} rule`);
  });

  test(`every ${pref.forced} rule mirrors a ${pref.feature} rule`, () => {
    for (const { file, root } of sheets) {
      const inMedia = new Set(
        preferenceMedia(root, pref.feature).flatMap((m) =>
          m.nodes.filter((n) => n.type === "rule").map((r) => selectorsOf(r).join(",")),
        ),
      );
      root.walkRules((rule) => {
        if (!rule.selectors.some((s) => s.includes(pref.forced))) return;
        assert.equal(rule.parent, root, `${file}: ${rule.selector} must be top level`);
        const mediaSelectors = withPrefix(selectorsOf(rule), pref.forced, pref.inMedia);
        assert.ok(
          inMedia.has(mediaSelectors.join(",")),
          `${file}: ${rule.selector} has no ${pref.media} counterpart`,
        );
      });
    }
  });
}
