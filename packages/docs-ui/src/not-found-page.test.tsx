import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { SearchProvider } from "fumadocs-ui/contexts/search";
import { act } from "react";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NOT_FOUND_ARTWORK_PATH, NotFoundPage } from "./not-found-page.js";
import { SearchButton } from "./search-button.js";

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

test("NotFoundPage renders the heading, the artwork, and the home link it is given", async () => {
  await render(<NotFoundPage homeHref="/beta-docs/@0.1" imageSrc="/beta-docs/brand/404-bg.webp" />);
  assert.equal(container.querySelector("h1")?.textContent, "Page not found");
  assert.equal(container.querySelector("img")?.getAttribute("src"), "/beta-docs/brand/404-bg.webp");
  const home = container.querySelector("a");
  assert.equal(home?.getAttribute("href"), "/beta-docs/@0.1");
  assert.equal(home?.textContent, "Go to the docs home");
  assert.ok(container.textContent?.includes("404"), "the status code shows over the artwork");
});

test("the artwork path is the theme's brand asset, root-relative", () => {
  assert.equal(NOT_FOUND_ARTWORK_PATH, "/brand/404-bg.webp");
});

test("SearchButton renders nothing outside a search provider", async () => {
  await render(<SearchButton />);
  assert.equal(container.querySelector("button"), null);
});

test("SearchButton opens the search dialog when search is enabled", async () => {
  // The default dialog is lazy-loaded by the provider; a stub keeps the test
  // to the button's contract: it flips `open` through the context.
  let opened = false;
  const Dialog = ({ open }: { open: boolean; onOpenChange: (open: boolean) => void }) => {
    if (open) opened = true;
    return null;
  };
  await render(
    <SearchProvider SearchDialog={Dialog} preload={false}>
      <SearchButton />
    </SearchProvider>,
  );
  const button = container.querySelector("button");
  assert.ok(button, "the button renders with search enabled");
  assert.match(button.textContent ?? "", /Search the docs/);
  assert.ok(container.querySelector("kbd"), "the hotkey hint renders");
  await act(async () => {
    button.click();
  });
  assert.equal(opened, true);
});
