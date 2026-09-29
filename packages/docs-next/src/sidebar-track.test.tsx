import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { SidebarTrack, TRACK_ATTRIBUTE } from "./sidebar-track.js";

// The desktop sidebar as Fumadocs renders it, reduced to what the track reads:
// the scroll area's content box, one open top-level section holding a page and
// an open subfolder, a collapsed section, and the footer the track mounts from.
const SIDEBAR = `
<aside id="nd-sidebar">
  <div data-radix-scroll-area-viewport>
    <div id="content">
      <div data-state="open">
        <div data-folder-row><a id="admin" data-active="false" href="/admin">Administration</a></div>
        <div data-folder-content="1" data-state="open" id="admin-content">
          <a id="users" data-active="false" href="/admin/users">Users</a>
          <div data-state="open">
            <div data-folder-row><a id="templates" data-active="false" href="/admin/templates">Templates</a></div>
            <div data-folder-content="2" data-state="open" id="templates-content">
              <a id="managing" data-active="true" aria-current="page" href="/admin/templates/managing">Managing</a>
            </div>
          </div>
          <a id="licensing" data-active="false" href="/admin/licensing">Licensing</a>
        </div>
      </div>
      <div data-state="closed">
        <div data-folder-row><a id="reference" data-active="false" href="/reference">Reference</a></div>
      </div>
    </div>
  </div>
  <div id="footer"></div>
</aside>`;

// Each row's box, top to bottom, as the browser would lay it out (36px rows, 2px gaps).
const BOXES: Record<string, [top: number, bottom: number]> = {
  content: [0, 400],
  admin: [0, 36],
  "admin-content": [38, 192],
  users: [40, 76],
  templates: [78, 114],
  "templates-content": [116, 154],
  managing: [118, 154],
  licensing: [156, 192],
  reference: [194, 230],
};

let root: Root | undefined;

/** Lets the track's scheduled remeasure run. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

async function mount() {
  await act(async () => root?.unmount());
  document.body.innerHTML = SIDEBAR;
  for (const [id, [top, bottom]] of Object.entries(BOXES)) {
    const element = document.getElementById(id);
    if (!element) throw new Error(`no #${id}`);
    element.getBoundingClientRect = () => DOMRect.fromRect({ y: top, height: bottom - top });
    if (element.tagName === "A") element.style.padding = "8px";
  }
  const footer = document.getElementById("footer");
  if (!footer) throw new Error("no footer");
  root = createRoot(footer);
  await act(async () => root?.render(<SidebarTrack />));
  await settle();
  return document.getElementById("content") as HTMLElement;
}

test("the track is one hidden graphic in the tree's scroll content", async () => {
  const content = await mount();
  const graphics = content.querySelectorAll(":scope > [aria-hidden='true']");
  assert.equal(graphics.length, 1);
  assert.ok(graphics[0]?.querySelector("svg path"));
  assert.ok(content.hasAttribute(TRACK_ATTRIBUTE));
  assert.equal(content.style.getPropertyValue("position"), "relative");
  assert.equal(document.getElementById("footer")?.textContent, "");
});

test("the track runs past the nested pages and steps in for the subfolder", async () => {
  const content = await mount();
  const d = content.querySelector("svg path")?.getAttribute("d") ?? "";
  // Users (depth 1), Templates (a depth-2 folder's row, so depth 1), Managing (depth 2), Licensing (depth 1).
  assert.equal(
    d,
    " M10.5 48 L10.5 68" +
      " C 10.5 82 10.5 72 10.5 86 L10.5 106" +
      " C 10.5 122 22.5 110 22.5 126 L22.5 146" +
      " C 22.5 160 10.5 150 10.5 164 L10.5 184",
  );
});

test("the current page is marked by the primary-colored copy clipped to its span", async () => {
  const content = await mount();
  const thumb = content.querySelector<SVGElement>("[data-track-thumb]");
  assert.ok(thumb, "a thumb is drawn");
  assert.ok(thumb.querySelector("path")?.classList.contains("stroke-fd-primary"));
  assert.equal(
    thumb.style.getPropertyValue("clip-path"),
    "polygon(0 126px, 100% 126px, 100% 146px, 0 146px)",
  );
});

test("no thumb is drawn while the current page is outside the open sections", async () => {
  const content = await mount();
  document.getElementById("managing")?.setAttribute("data-active", "false");
  document.getElementById("managing")?.removeAttribute("aria-current");
  await settle();
  assert.equal(content.querySelector("[data-track-thumb]"), null);
});
