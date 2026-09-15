import assert from "node:assert/strict";
import test from "node:test";
import { coderFaviconIcons, coderFaviconIconsFor } from "./favicons.js";

// The wiring mirrors coder/coder#28820 exactly: the light icon serves dark
// browser chrome and the dark icon serves light chrome, in svg (primary) and
// png (alternate) forms.

test("coderFaviconIcons swaps the light and dark icons on prefers-color-scheme", () => {
  const icons = coderFaviconIcons as {
    icon: { url: string; type: string; media: string }[];
    other: { rel: string; url: string; type: string; media: string }[];
  };

  assert.deepEqual(icons.icon, [
    {
      url: "/favicon-light.svg",
      type: "image/svg+xml",
      media: "(prefers-color-scheme: dark)",
    },
    {
      url: "/favicon-dark.svg",
      type: "image/svg+xml",
      media: "(prefers-color-scheme: light)",
    },
  ]);
  assert.deepEqual(icons.other, [
    {
      rel: "alternate icon",
      url: "/favicon-light.png",
      type: "image/png",
      media: "(prefers-color-scheme: dark)",
    },
    {
      rel: "alternate icon",
      url: "/favicon-dark.png",
      type: "image/png",
      media: "(prefers-color-scheme: light)",
    },
  ]);
});

test("coderFaviconIconsFor prefixes every icon URL with the base path", () => {
  const icons = coderFaviconIconsFor("/beta-docs") as {
    icon: { url: string }[];
    other: { url: string }[];
  };
  assert.deepEqual(
    [...icons.icon, ...icons.other].map((entry) => entry.url),
    [
      "/beta-docs/favicon-light.svg",
      "/beta-docs/favicon-dark.svg",
      "/beta-docs/favicon-light.png",
      "/beta-docs/favicon-dark.png",
    ],
  );
});

test("coderFaviconIconsFor with an empty base path equals the root wiring", () => {
  assert.deepEqual(coderFaviconIconsFor(""), coderFaviconIcons);
});
