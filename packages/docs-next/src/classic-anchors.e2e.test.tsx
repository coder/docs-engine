import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, test } from "node:test";
import { normalizeStepHeadings } from "@coder/docs-transforms";
import { coderMdxOptions } from "@coder/docs-transforms/mdx-config";
import { getMDXComponents } from "@coder/docs-ui";
import { createProcessor, run } from "@mdx-js/mdx";
import { applyMdxPreset } from "fumadocs-mdx/config";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import * as runtime from "react/jsx-runtime";

// Inbound links to the classic coder.com/docs must keep landing: real coder/coder
// pages go through the sync's step normalization and the full MDX chain, render
// with the site's components, and every anchor the classic renderer gave them
// must resolve. The expected ids are what the classic stack (remark, rehype-raw,
// rehype-slug) produces for the same files.

const fixture = (name: string) =>
  readFile(new URL(`../test/fixtures/classic-anchors/${name}`, import.meta.url), "utf8");

const CLASSIC_IDS = {
  "get-started.md": [
    "step-1-install-a-container-runtime",
    "linux",
    "macos",
    "windows",
    "step-2-install-and-start-coder",
    "linuxmacos",
    "windows-1",
  ],
  "docker.md": [
    "install-coder-via-docker-compose",
    "install-coder-via-docker-run",
    "built-in-database-quick",
    "external-database-recommended",
    "install-the-preview-release",
  ],
} as const;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  window.history.replaceState(null, "", "/");
});

async function renderPage(name: keyof typeof CLASSIC_IDS, hash = "") {
  window.history.replaceState(null, "", `/${hash}`);
  const md = normalizeStepHeadings(await fixture(name));
  const resolved = await applyMdxPreset(coderMdxOptions)("bundler");
  const processor = createProcessor({ ...resolved, format: "md", outputFormat: "function-body" });
  const file = await processor.process({ value: md, path: name });
  const { default: Content } = await run(String(file), { ...runtime, baseUrl: import.meta.url });
  await act(async () => {
    root.render(<Content components={getMDXComponents()} />);
  });
  // Fumadocs scrolls a hash target into view on the next frame.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

const byId = (id: string) => document.getElementById(id);

for (const name of Object.keys(CLASSIC_IDS) as (keyof typeof CLASSIC_IDS)[]) {
  test(`every classic anchor on ${name} resolves`, async () => {
    await renderPage(name);
    const missing = CLASSIC_IDS[name].filter((id) => !byId(id));
    assert.deepEqual(missing, []);
  });

  test(`every in-page link on ${name} lands on an element`, async () => {
    await renderPage(name);
    const links = [...container.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
    const dangling = links
      .map((link) => decodeURIComponent(link.getAttribute("href")?.slice(1) ?? ""))
      .filter((id) => id && !byId(id));
    assert.deepEqual(dangling, []);
  });

  test(`every tab on ${name} controls a panel that exists`, async () => {
    await renderPage(name);
    const tabs = [...container.querySelectorAll('[role="tab"]')];
    assert.ok(tabs.length > 0);
    for (const tab of tabs) {
      const panel = byId(tab.getAttribute("aria-controls") ?? "");
      assert.equal(panel?.getAttribute("role"), "tabpanel", tab.textContent ?? "");
      assert.equal(panel?.getAttribute("aria-labelledby"), tab.id);
    }
  });
}

test("a step heading keeps its classic id and shows the title without the step prefix", async () => {
  await renderPage("get-started.md");
  const heading = byId("step-2-install-and-start-coder");
  assert.equal(heading?.tagName, "H2");
  assert.ok(
    heading?.textContent?.startsWith("Install and start Coder"),
    heading?.textContent ?? "",
  );
  assert.ok(heading?.closest(".fd-steps"), "the heading is still rendered as a step");
});

test("a tab heading's classic id names the panel that holds its content", async () => {
  await renderPage("docker.md");
  const panel = byId("install-coder-via-docker-run");
  assert.equal(panel?.getAttribute("role"), "tabpanel");
  assert.ok(panel?.querySelector("#built-in-database-quick"));
});

test("a combined OS label's classic id names the first tab it was split into", async () => {
  await renderPage("get-started.md");
  const panel = byId("linuxmacos");
  assert.equal(panel?.getAttribute("role"), "tabpanel");
  const tab = byId(panel?.getAttribute("aria-labelledby") ?? "");
  assert.equal(tab?.textContent, "Linux");
});

test("a hash naming a tab that is not the default opens that tab", async () => {
  await renderPage("get-started.md", "#windows-1");
  const panel = byId("windows-1");
  assert.equal(panel?.getAttribute("data-state"), "active");
  const tab = byId(panel?.getAttribute("aria-labelledby") ?? "");
  assert.equal(tab?.getAttribute("aria-selected"), "true");
});

test("a hash naming a heading inside a tab that is not the default opens that tab", async () => {
  await renderPage("docker.md", "#external-database-recommended");
  const heading = byId("external-database-recommended");
  assert.equal(heading?.closest('[role="tabpanel"]')?.getAttribute("data-state"), "active");
  assert.equal(byId("install-coder-via-docker-compose")?.getAttribute("data-state"), "inactive");
});
