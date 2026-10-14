import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { OSTab } from "./os-tab.js";
import { Tab, Tabs } from "./tabs.js";

// The tab sets the tabs transform emits, rendered against the real fumadocs-ui
// Tabs: a panel can carry the id its heading had on the classic site.

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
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

const DOCKER = ["Install Coder via docker compose", "Install Coder via docker run"];

async function renderDocker() {
  await act(async () => {
    root.render(
      <Tabs items={DOCKER} groupId="coder-docs-tab:docker" persist>
        <Tab value={DOCKER[0]} id="install-coder-via-docker-compose">
          compose steps
        </Tab>
        <Tab value={DOCKER[1]} id="install-coder-via-docker-run">
          <h3 id="external-database-recommended">External database (recommended)</h3>
        </Tab>
      </Tabs>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

async function renderOS() {
  await act(async () => {
    root.render(
      <OSTab items={["Linux", "macOS", "Windows"]}>
        <Tab value="Linux" id="linuxmacos">
          curl
        </Tab>
        <Tab value="macOS">curl</Tab>
        <Tab value="Windows" id="windows-1">
          winget
        </Tab>
      </OSTab>,
    );
  });
}

function assertTabsControlRealPanels() {
  const tabs = [...container.querySelectorAll('[role="tab"]')];
  assert.ok(tabs.length > 0);
  for (const tab of tabs) {
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    assert.equal(panel?.getAttribute("role"), "tabpanel", tab.textContent ?? "");
    assert.equal(panel?.getAttribute("aria-labelledby"), tab.id);
  }
}

test("Tabs points every tab at its panel when a panel carries its own id", async () => {
  await renderDocker();
  assertTabsControlRealPanels();
  assert.equal(
    document.getElementById("install-coder-via-docker-run")?.getAttribute("role"),
    "tabpanel",
  );
});

test("OSTab points every tab at its panel when a panel carries its own id", async () => {
  await renderOS();
  assertTabsControlRealPanels();
  assert.equal(document.getElementById("windows-1")?.getAttribute("role"), "tabpanel");
});

test("Tabs keeps an inactive panel's content in the page, hidden", async () => {
  await renderDocker();
  const heading = document.getElementById("external-database-recommended");
  const panel = heading?.closest('[role="tabpanel"]');
  assert.equal(panel?.getAttribute("data-state"), "inactive");
  assert.ok(panel?.classList.contains("data-[state=inactive]:hidden"));
});

test("Tabs opens the tab a hash names", async () => {
  window.history.replaceState(null, "", "/#install-coder-via-docker-run");
  await renderDocker();
  const panel = document.getElementById("install-coder-via-docker-run");
  assert.equal(panel?.getAttribute("data-state"), "active");
});

test("Tabs opens the tab holding the heading a hash names", async () => {
  window.history.replaceState(null, "", "/#external-database-recommended");
  await renderDocker();
  const panel = document.getElementById("external-database-recommended")?.closest("[role]");
  assert.equal(panel?.getAttribute("data-state"), "active");
});

test("OSTab opens the tab a hash names over the detected OS", async () => {
  window.history.replaceState(null, "", "/#windows-1");
  await renderOS();
  assert.equal(document.getElementById("windows-1")?.getAttribute("data-state"), "active");
});
