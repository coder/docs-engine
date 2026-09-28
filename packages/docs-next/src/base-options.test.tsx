import assert from "node:assert/strict";
import test from "node:test";
import { CODER_SOCIAL_LINKS, CoderMark } from "@coder/docs-ui";
import { renderToFragment } from "../test/dom.js";
import { homeLinkItem, socialLinkItems } from "./base-options.js";

test("the social links follow coder.com's footer, GitHub first", () => {
  const items = socialLinkItems();
  assert.deepEqual(
    items.map((item) => (item.type === "icon" ? [item.text, item.url] : null)),
    [
      ["GitHub", "https://github.com/coder/coder"],
      ["X", "https://twitter.com/coderhq"],
      ["LinkedIn", "https://www.linkedin.com/company/coderhq/"],
      ["Discord", "https://cdr.co/discord-t4v3GFQdEF"],
      ["YouTube", "https://www.youtube.com/channel/UCWexK_ECcUU3vEIdb-VYkfw"],
    ],
  );
});

test("each social link opens a new tab and its accessible name says so", () => {
  for (const [i, item] of socialLinkItems().entries()) {
    assert.equal(item.type, "icon");
    if (item.type !== "icon") continue;
    assert.equal(item.external, true);
    assert.equal(item.label, `${CODER_SOCIAL_LINKS[i]?.name} (opens in a new tab)`);
    assert.equal(item.icon, CODER_SOCIAL_LINKS[i]?.icon);
  }
});

test("the home item is Coder's mark, in this tab, named for where it goes", () => {
  const item = homeLinkItem("https://coder.com/");
  assert.equal(item.type, "icon");
  if (item.type !== "icon") return;
  assert.equal(item.url, "https://coder.com/");
  assert.equal(item.external, false);
  assert.equal(item.label, "Coder home");
  assert.equal((item.icon as { type?: unknown }).type, CoderMark);
});

test("the home mark is drawn in the same round button as the social links", () => {
  const item = homeLinkItem("https://coder.com/");
  if (item.type !== "icon") throw new Error("expected an icon item");
  const svg = renderToFragment(item.icon).querySelector("svg");
  assert.ok(svg?.classList.contains("docs-social-icon"), "shares the social icons' button styling");
  assert.equal(svg?.getAttribute("aria-hidden"), "true");
});
