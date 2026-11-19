import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { OSTab } from "./os-tab.js";
import { Tab, Tabs } from "./tabs.js";

// The tab sets the tabs transform emits, rendered against the real fumadocs-ui
// Tabs: a panel can carry the id its heading had on the classic site.

let container: HTMLElement;
let root: Root;
let scrolledTo: Element[];
const scrollIntoView = window.Element.prototype.scrollIntoView;

beforeEach(() => {
  window.sessionStorage.clear();
  window.localStorage.clear();
  scrolledTo = [];
  window.Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this);
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  window.Element.prototype.scrollIntoView = scrollIntoView;
  window.history.replaceState(null, "", "/");
});

const COMPOSE = "Install Coder via docker compose";
const RUN = "Install Coder via docker run";
const DOCKER = [COMPOSE, RUN];
const DOCKER_GROUP = "coder-docs-tab:install-coder-via-docker-compose-install-coder-via-docker-run";

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

// The fragment handler runs on `hashchange` and scrolls on the next frame, both async.
async function settleUntil(done: () => boolean) {
  for (let waited = 0; !done() && waited < 2000; waited += 10) await settle();
}

async function renderDocker() {
  await act(async () => {
    root.render(
      <>
        <Tabs items={DOCKER} groupId={DOCKER_GROUP} persist>
          <Tab value={COMPOSE} id="install-coder-via-docker-compose">
            compose steps
          </Tab>
          <Tab value={RUN} id="install-coder-via-docker-run">
            <h3 id="external-database-recommended">External database (recommended)</h3>
          </Tab>
        </Tabs>
        <a href="#external-database-recommended">steps above</a>
      </>,
    );
  });
  await settle();
}

async function renderOS(items = ["Linux", "macOS", "Windows"]) {
  await act(async () => {
    root.render(
      <OSTab items={items}>
        {items.includes("Linux") ? (
          <Tab value="Linux" id="linuxmacos">
            curl
          </Tab>
        ) : null}
        <Tab value="macOS">curl</Tab>
        <Tab value="Windows" id="windows-1">
          winget
        </Tab>
      </OSTab>,
    );
  });
  await settle();
}

const byId = (id: string) => document.getElementById(id);

// Resolve each IDREFS list the way assistive technology does: split on
// whitespace and look every token up.
function refs(element: Element, attribute: string): (HTMLElement | null)[] {
  const value = element.getAttribute(attribute) ?? "";
  return value.split(/\s+/).filter(Boolean).map(byId);
}

function assertTabsAndPanelsNameEachOther() {
  const tabs = [...container.querySelectorAll('[role="tab"]')];
  const panels = [...container.querySelectorAll('[role="tabpanel"]')];
  assert.ok(tabs.length > 0);
  assert.equal(panels.length, tabs.length);
  for (const element of [...tabs, ...panels]) {
    assert.doesNotMatch(element.id, /\s/, `id with whitespace: ${element.id}`);
  }
  for (const tab of tabs) {
    const controlled = refs(tab, "aria-controls");
    assert.equal(controlled.length, 1, tab.textContent ?? "");
    assert.equal(controlled[0]?.getAttribute("role"), "tabpanel", tab.textContent ?? "");
  }
  for (const panel of panels) {
    const labels = refs(panel, "aria-labelledby");
    assert.ok(labels.length > 0, panel.id);
    assert.ok(
      labels.every((label) => label?.getAttribute("role") === "tab"),
      `${panel.id} is labelled by ${panel.getAttribute("aria-labelledby")}`,
    );
    const name = labels.map((label) => label?.textContent ?? "").join(" ");
    assert.ok(name.trim(), `${panel.id} has no accessible name`);
  }
}

const scrolledToId = (id: string) => scrolledTo.some((element) => element.id === id);

const activePanel = () => container.querySelector('[role="tabpanel"][data-state="active"]');

test("Tabs and its panels name each other, multi-word labels included", async () => {
  await renderDocker();
  assertTabsAndPanelsNameEachOther();
  assert.equal(byId("install-coder-via-docker-run")?.getAttribute("role"), "tabpanel");
});

test("OSTab and its panels name each other, a panel without an id included", async () => {
  await renderOS();
  assertTabsAndPanelsNameEachOther();
  assert.equal(byId("windows-1")?.getAttribute("role"), "tabpanel");
});

test("Tabs keeps an inactive panel's content in the page, hidden without CSS", async () => {
  await renderDocker();
  const panel = byId("external-database-recommended")?.closest('[role="tabpanel"]');
  assert.equal(panel?.getAttribute("data-state"), "inactive");
  assert.ok(panel?.hasAttribute("hidden"));
  assert.ok(!activePanel()?.hasAttribute("hidden"));
});

test("Tabs falls back to its first tab when the saved value is not one of its tabs", async () => {
  window.localStorage.setItem(DOCKER_GROUP, "install-coder via helm");
  await renderDocker();
  assert.equal(activePanel()?.id, "install-coder-via-docker-compose");
});

test("OSTab falls back to its first tab when the saved OS is not one of its tabs", async () => {
  window.sessionStorage.setItem("os", "linux");
  await renderOS(["macOS", "Windows"]);
  assert.equal(activePanel()?.textContent, "curl");
});

test("Tabs opens the tab a hash names", async () => {
  window.history.replaceState(null, "", "/#install-coder-via-docker-run");
  await renderDocker();
  assert.equal(activePanel()?.id, "install-coder-via-docker-run");
});

test("Tabs opens the tab holding the heading a hash names and scrolls to the heading", async () => {
  window.history.replaceState(null, "", "/#external-database-recommended");
  await renderDocker();
  await settleUntil(() => scrolledToId("external-database-recommended"));
  assert.equal(activePanel()?.id, "install-coder-via-docker-run");
  assert.ok(scrolledToId("external-database-recommended"));
});

test("a same-page link to a heading in an inactive tab opens that tab", async () => {
  await renderDocker();
  assert.equal(activePanel()?.id, "install-coder-via-docker-compose");
  await act(async () => {
    container.querySelector<HTMLAnchorElement>('a[href="#external-database-recommended"]')?.click();
  });
  await settleUntil(() => scrolledToId("external-database-recommended"));
  assert.equal(window.location.hash, "#external-database-recommended");
  assert.equal(activePanel()?.id, "install-coder-via-docker-run");
  assert.ok(scrolledToId("external-database-recommended"));
});

test("OSTab opens the tab a hash names over the detected OS", async () => {
  window.history.replaceState(null, "", "/#windows-1");
  await renderOS();
  assert.equal(activePanel()?.id, "windows-1");
});

test("Radix tabs resolves to one copy for this package and fumadocs-ui", () => {
  const ours = createRequire(import.meta.url);
  const fumadocsEntry = ours.resolve("fumadocs-ui/components/tabs");
  const theirs = createRequire(fumadocsEntry);
  assert.equal(
    realpathSync(theirs.resolve("@radix-ui/react-tabs")),
    realpathSync(ours.resolve("@radix-ui/react-tabs")),
  );
});
