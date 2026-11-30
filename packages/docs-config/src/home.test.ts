import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHomeFile } from "./home.js";

const valid = {
  hero: {
    title: "Coder documentation",
    primary: { title: "Start the Quickstart", href: "/get-started" },
    secondary: { title: "Install Coder", href: "/install" },
  },
  install: {
    title: "Install Coder",
    steps: [
      { comment: "Install the CLI", command: "curl -fsSL https://coder.com/install.sh | sh" },
    ],
    link: { title: "Follow the Quickstart", href: "/get-started" },
  },
  popular: ["/mcp-server", { title: "Connect over SSH", href: "/workspaces/workspace-access#ssh" }],
  audiences: [
    {
      id: "platform",
      label: "Platform teams",
      title: "Install and run Coder",
      description: "Deploy the control plane.",
      icon: "HardDrives",
      href: "/install",
      links: ["/install/server/requirements"],
    },
  ],
  integrations: [
    {
      label: "Run on",
      items: [
        { name: "Kubernetes", href: "/install/server/kubernetes", logo: "kubernetes" },
        { name: "Air-gapped networks", href: "/install/prepare/airgap", icon: "WifiSlash" },
      ],
    },
  ],
  sections: { exclude: ["/support"], icons: { "/install": "DownloadSimple" } },
  help: {
    title: "Can't find what you need?",
    text: "Ask the community.",
    links: [
      { title: "Get support", href: "/support" },
      { title: "Join Discord", href: "https://discord.gg/coder" },
    ],
  },
};

const withChange = (change: (file: typeof valid) => void) => {
  const file = structuredClone(valid);
  change(file);
  return JSON.stringify(file);
};

// The item at `index`, failing the test rather than asserting it exists.
function at<T>(items: T[], index = 0): T {
  const item = items[index];
  assert.ok(item, `fixture has no item ${index}`);
  return item;
}

test("a file saved on Windows, with a byte order mark and CRLF line endings, parses", () => {
  const windows = `\uFEFF${JSON.stringify(valid, null, 2).replaceAll("\n", "\r\n")}`;
  const result = parseHomeFile(windows);
  assert.equal(result.ok, true, result.ok ? "" : result.issues.join("\n"));
});

test("a link that leaves the docs is rejected, wherever it appears", () => {
  for (const href of [
    "https://evil.example/install",
    "//evil.example/install",
    "javascript:alert(1)",
    "/install/../../etc",
    "/install?next=https://evil.example",
  ]) {
    const result = parseHomeFile(withChange((file) => (at(file.audiences).links = [href])));
    assert.equal(result.ok, false, href);
  }
  const external = parseHomeFile(
    withChange((file) => (at(file.help.links, 1).href = "https://evil.example/support")),
  );
  assert.equal(external.ok, false);
  assert.match(external.ok ? "" : external.issues.join("\n"), /^help\.links\.1\.href/m);
});

test("an integration names exactly one of a logo or an icon", () => {
  const both = parseHomeFile(
    withChange((file) => Object.assign(at(at(file.integrations).items), { icon: "Stack" })),
  );
  assert.equal(both.ok, false);
  const neither = parseHomeFile(
    withChange((file) => delete (at(at(file.integrations).items) as { logo?: string }).logo),
  );
  assert.equal(neither.ok, false);
});

test("a long hostile route is rejected without backtracking", () => {
  const started = performance.now();
  const result = parseHomeFile(withChange((file) => (file.popular = [`/${"a".repeat(190)}!`])));
  assert.equal(result.ok, false);
  // A backtracking pattern takes minutes on this input; a linear one, well under a millisecond.
  assert.ok(performance.now() - started < 1000, "route validation took over a second");
});
