import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { FrameworkProvider } from "fumadocs-core/framework";
// The panel docs-ui's TabSet renders: fumadocs-ui's own keeps `id` off the element.
import { TabsContent } from "@radix-ui/react-tabs";
import { TabsList, TabsTrigger } from "fumadocs-ui/components/tabs";
import { Tabs as TabsRoot } from "fumadocs-ui/components/tabs.unstyled";
import { type ReactNode, act, useState } from "react";
import { type Root, createRoot } from "react-dom/client";
import { UserContentAnchors } from "./user-content-anchors.js";

// Raw `<a id>`/`<a name>` anchors as the sanitizer emits them: `user-content-`
// prefixed, so an incoming `#foo` has to be mapped to them on the client.

interface Scroll {
  target: Element;
  options: ScrollIntoViewOptions | boolean | undefined;
}

let container: HTMLElement;
let root: Root;
let scrolls: Scroll[];
const scrollIntoView = window.Element.prototype.scrollIntoView;

beforeEach(() => {
  scrolls = [];
  window.Element.prototype.scrollIntoView = function (
    this: Element,
    options?: ScrollIntoViewOptions | boolean,
  ) {
    scrolls.push({ target: this, options });
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.Element.prototype.scrollIntoView = scrollIntoView;
  window.history.replaceState(null, "", "/");
});

async function frames(count = 5) {
  for (let i = 0; i < count; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  }
}

async function mount(content: ReactNode, url = "/docs/page") {
  window.history.replaceState(null, "", url);
  const pathname = new URL(url, window.location.href).pathname;
  await act(async () =>
    root.render(
      <FrameworkProvider
        usePathname={() => pathname}
        useRouter={() => ({ push() {}, refresh() {} })}
        useParams={() => ({})}
      >
        {content}
        <UserContentAnchors />
      </FrameworkProvider>,
    ),
  );
  await frames();
}

async function changeHash(hash: string) {
  window.history.replaceState(null, "", hash);
  await act(async () => {
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  });
  await frames();
}

const byId = (id: string) => document.getElementById(id);

// Raw HTML as the corpus writes it, after the sanitizer's prefixing, parsed
// rather than written as JSX.
function Markup({ html }: { html: string }) {
  return (
    <div
      ref={(element) => {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        element?.replaceChildren(...parsed.body.childNodes);
      }}
    />
  );
}

test("an element with the fragment's exact id wins over the prefixed anchor", async () => {
  await mount(
    <Markup
      html={`<h2 id="getting-started">Getting started</h2>
<a id="user-content-getting-started"></a>`}
    />,
    "/docs/page#getting-started",
  );
  assert.equal(scrolls.length, 0);
});

test("an element with the fragment's exact name wins over the prefixed anchor", async () => {
  await mount(
    <Markup html={`<a name="legacy"></a><a id="user-content-legacy"></a>`} />,
    "/docs/page#legacy",
  );
  assert.equal(scrolls.length, 0);
});

test("a non-anchor element with the fragment's name doesn't block the prefixed anchor", async () => {
  const meta = document.createElement("meta");
  meta.name = "description";
  document.head.append(meta);
  try {
    await mount(
      <Markup html={`<a id="user-content-description"></a>`} />,
      "/docs/page#description",
    );
  } finally {
    meta.remove();
  }
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0]?.target.id, "user-content-description");
});

test("a fragment that matches only the prefixed id scrolls to that anchor", async () => {
  await mount(
    <Markup
      html={`<a id="user-content-working-hours"></a>
<h3 id="work-schedule">Work schedule</h3>`}
    />,
    "/user-guides/workspace-scheduling#working-hours",
  );
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0]?.target.id, "user-content-working-hours");
  assert.deepEqual(scrolls[0]?.options, { block: "start", behavior: "instant" });
});

test("a fragment that matches only a prefixed name scrolls to that anchor", async () => {
  await mount(
    <Markup html={`<a name="user-content-old-section"></a>`} />,
    "/docs/page#old-section",
  );
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0]?.target.getAttribute("name"), "user-content-old-section");
});

test("a percent-encoded fragment is decoded before the lookup", async () => {
  await mount(
    <Markup html={`<a id="user-content-café"></a><a id="user-content-a&quot;]b"></a>`} />,
    "/docs/page#caf%C3%A9",
  );
  assert.equal(scrolls[0]?.target.id, "user-content-café");
  await changeHash("#a%22%5Db");
  assert.equal(scrolls[1]?.target.id, 'user-content-a"]b');
});

test("a hashchange after load scrolls to the prefixed anchor, smoothly", async () => {
  await mount(
    <Markup
      html={`<a id="user-content-debugging-the-startup-script"></a>
<h3 id="debug-the-startup-script">Debug the startup script</h3>`}
    />,
  );
  assert.equal(scrolls.length, 0);
  await changeHash("#debugging-the-startup-script");
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0]?.target.id, "user-content-debugging-the-startup-script");
  assert.deepEqual(scrolls[0]?.options, { block: "start", behavior: "smooth" });
  await changeHash("#debug-the-startup-script");
  assert.equal(scrolls.length, 1, "a heading's own fragment is left to the browser");
});

// The tab set shape a tabs transform emits when every panel stays mounted:
// the inactive panel is `hidden`, and its `aria-labelledby` names its trigger.
function MountedTabs() {
  const [value, setValue] = useState("cli");
  const items = ["cli", "template-builder"];
  return (
    <TabsRoot value={value} onValueChange={setValue}>
      <TabsList>
        {items.map((v) => (
          <TabsTrigger key={v} value={v} id={`t-tab-${v}`} aria-controls={`t-panel-${v}`}>
            {v}
          </TabsTrigger>
        ))}
      </TabsList>
      {items.map((v) => (
        <TabsContent
          key={v}
          value={v}
          id={`t-panel-${v}`}
          aria-labelledby={`t-tab-${v}`}
          forceMount
          hidden={v !== value}
        >
          {v === "template-builder" ? (
            <Markup
              html={`<a id="user-content-disabling-the-template-builder"></a>
<h4 id="turn-off-the-template-builder">Turn off the template builder</h4>`}
            />
          ) : (
            <p>coder templates init</p>
          )}
        </TabsContent>
      ))}
    </TabsRoot>
  );
}

test("a prefixed anchor inside a hidden tab panel opens that tab first", async () => {
  await mount(<MountedTabs />, "/docs/page#disabling-the-template-builder");
  const panel = byId("t-panel-template-builder");
  assert.equal(panel?.hidden, false, "the panel holding the anchor is shown");
  assert.equal(byId("t-tab-template-builder")?.getAttribute("aria-selected"), "true");
  assert.equal(byId("t-panel-cli")?.hidden, true);
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0]?.target.id, "user-content-disabling-the-template-builder");
});

// The OS tabs' shape: an uncontrolled, persisted group whose panels all stay mounted.
function PersistedTabs() {
  const items = ["linux", "macos"];
  return (
    <TabsRoot defaultValue="linux" groupId="os" persist>
      <TabsList>
        {items.map((v) => (
          <TabsTrigger key={v} value={v} id={`p-tab-${v}`} aria-controls={`p-panel-${v}`}>
            {v}
          </TabsTrigger>
        ))}
      </TabsList>
      {items.map((v) => (
        <TabsContent
          key={v}
          value={v}
          id={`p-panel-${v}`}
          aria-labelledby={`p-tab-${v}`}
          forceMount
        >
          {v === "macos" ? (
            <Markup html={`<a id="user-content-install-with-brew"></a>`} />
          ) : (
            <p>curl -L https://coder.com/install.sh | sh</p>
          )}
        </TabsContent>
      ))}
    </TabsRoot>
  );
}

test("opening a persisted tab for a deep link leaves the reader's stored choice alone", async () => {
  localStorage.setItem("os", "linux");
  sessionStorage.removeItem("os");
  try {
    await mount(<PersistedTabs />, "/docs/page#install-with-brew");
    assert.equal(byId("p-tab-macos")?.getAttribute("aria-selected"), "true");
    assert.equal(scrolls[0]?.target.id, "user-content-install-with-brew");
    assert.equal(localStorage.getItem("os"), "linux");
    assert.equal(sessionStorage.getItem("os"), null);
  } finally {
    localStorage.removeItem("os");
    sessionStorage.removeItem("os");
  }
});

test("a prefixed anchor inside a closed details element opens it", async () => {
  await mount(
    <Markup
      html={`<details><summary>Add cgroup_memory and cgroup_enable to cmdline.txt:</summary>
<details><summary>Raspberry Pi OS Lite</summary>
<a id="user-content-unable-to-query-containermemory"></a>
</details>
</details>`}
    />,
    "/docs/page#unable-to-query-containermemory",
  );
  const details = [...container.querySelectorAll("details")];
  assert.equal(details.length, 2);
  for (const element of details) assert.equal(element.open, true);
  assert.equal(scrolls[0]?.target.id, "user-content-unable-to-query-containermemory");
});

test("a fragment that matches nothing does nothing", async () => {
  await mount(
    <Markup
      html={`<details><summary>Advanced</summary><a id="user-content-tuning"></a></details>`}
    />,
    "/docs/page#missing",
  );
  assert.equal(scrolls.length, 0);
  assert.equal(container.querySelector("details")?.open, false);
});

test("a client-side navigation to another page follows the new fragment", async () => {
  const content = (
    <Markup
      html={`<a id="user-content-configuring-sso"></a>
<h2 id="configure-sso">Configure SSO</h2>`}
    />
  );
  await mount(content, "/admin/templates");
  assert.equal(scrolls.length, 0);
  await mount(content, "/admin/users#configuring-sso");
  assert.equal(scrolls.length, 1);
  assert.equal(scrolls[0]?.target.id, "user-content-configuring-sso");
});
