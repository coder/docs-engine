import assert from "node:assert/strict";
import test from "node:test";
import { coderFaviconIcons } from "./favicons.js";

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
