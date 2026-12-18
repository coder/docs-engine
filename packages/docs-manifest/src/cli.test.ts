import assert from "node:assert/strict";
import { test } from "node:test";
import { fixtureItems } from "./test-fixtures.js";
import { parseCliArgs, runCli } from "./cli.js";

test("parses each command and its required flags", () => {
  assert.deepEqual(parseCliArgs(["create", "--slug", "docs-versions"]), {
    name: "create",
    slug: "docs-versions",
  });
  assert.deepEqual(parseCliArgs(["validate", "--file", "x.json"]), {
    name: "validate",
    file: "x.json",
  });
  assert.deepEqual(parseCliArgs(["write", "--file", "x.json"]), { name: "write", file: "x.json" });
  assert.deepEqual(parseCliArgs(["show"]), { name: "show" });
  assert.throws(() => parseCliArgs(["write"]), /--file/);
  assert.throws(() => parseCliArgs(["frobnicate"]), /unknown command/);
});

test("drops leading -- separators that pnpm 10.x forwards into argv", () => {
  assert.deepEqual(parseCliArgs(["--", "show"]), { name: "show" });
  assert.deepEqual(parseCliArgs(["--", "--", "validate", "--file", "x"]), {
    name: "validate",
    file: "x",
  });
});

test("validate parses the file and prints the assembled document", async () => {
  const output = await runCli(
    { name: "validate", file: "items.json" },
    {
      env: {},
      readFile: async () => JSON.stringify(fixtureItems),
      now: () => new Date("2026-09-05T12:00:00Z"),
    },
  );
  const document = JSON.parse(output);
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.mainline, "2.37");
});

test("validate rejects a malformed banner instead of silently dropping it", async () => {
  await assert.rejects(
    runCli(
      { name: "validate", file: "items.json" },
      {
        env: {},
        readFile: async () =>
          JSON.stringify({
            ...fixtureItems,
            banner: { enabled: true, legacyBase: "http://coder.com/docs" },
          }),
        now: () => new Date("2026-09-05T12:00:00Z"),
      },
    ),
    /banner/,
  );
});

test("validate and write reject a malformed feedback item instead of silently dropping it", async () => {
  const readFile = async () =>
    JSON.stringify({ ...fixtureItems, feedback: { enabled: "false", muted: [] } });
  const now = () => new Date("2026-09-05T12:00:00Z");
  await assert.rejects(
    runCli({ name: "validate", file: "items.json" }, { env: {}, readFile, now }),
    /feedback/,
  );
  const sent: unknown[] = [];
  await assert.rejects(
    runCli(
      { name: "write", file: "items.json" },
      {
        env: { VERCEL_TOKEN: "t", VERCEL_TEAM_ID: "team", DOCS_VERSIONS_GLOBAL_CONFIG_ID: "ecfg" },
        readFile,
        now,
        writeItems: async (_target: unknown, writes: unknown[]) => void sent.push(...writes),
      },
    ),
    /feedback/,
  );
  assert.equal(sent.length, 0);
});

test("write requires the three environment variables and sends the file's keys", async () => {
  const sent: unknown[] = [];
  const deps = {
    env: { VERCEL_TOKEN: "t", VERCEL_TEAM_ID: "team", DOCS_VERSIONS_GLOBAL_CONFIG_ID: "ecfg" },
    readFile: async () => JSON.stringify({ mainline: "2.37" }),
    now: () => new Date(),
    writeItems: async (_target: unknown, writes: unknown[]) => {
      sent.push(...writes);
    },
  };
  const output = await runCli({ name: "write", file: "items.json" }, deps);
  assert.deepEqual(sent, [{ key: "mainline", value: "2.37" }]);
  assert.match(output, /1 item/);
  await assert.rejects(
    runCli({ name: "write", file: "items.json" }, { ...deps, env: {} }),
    /VERCEL_TOKEN/,
  );
});

test("write refuses a file that does not parse as a manifest", async () => {
  await assert.rejects(
    runCli(
      { name: "write", file: "items.json" },
      {
        env: { VERCEL_TOKEN: "t", VERCEL_TEAM_ID: "team", DOCS_VERSIONS_GLOBAL_CONFIG_ID: "ecfg" },
        readFile: async () => JSON.stringify({ mainline: "v2.37" }),
        now: () => new Date(),
        writeItems: async () => {
          throw new Error("must not be called");
        },
      },
    ),
    /mainline/,
  );
});

test("show reads with DOCS_VERSIONS_GLOBAL_CONFIG when it is set, and needs no write token", async () => {
  const connections: string[] = [];
  const output = await runCli(
    { name: "show" },
    {
      env: { DOCS_VERSIONS_GLOBAL_CONFIG: "https://edge-config.vercel.com/ecfg_a?token=r" },
      readFile: async () => "",
      now: () => new Date("2026-11-05T00:00:00Z"),
      readItems: async () => {
        throw new Error("must not be called");
      },
      readItemsWithConnection: async (connection) => {
        connections.push(connection);
        return fixtureItems;
      },
    },
  );
  assert.deepEqual(connections, ["https://edge-config.vercel.com/ecfg_a?token=r"]);
  assert.deepEqual(JSON.parse(output).items, fixtureItems);
});

test("show without DOCS_VERSIONS_GLOBAL_CONFIG reads through the REST API", async () => {
  let called = false;
  await runCli(
    { name: "show" },
    {
      env: { VERCEL_TOKEN: "t", VERCEL_TEAM_ID: "team", DOCS_VERSIONS_GLOBAL_CONFIG_ID: "ecfg" },
      readFile: async () => "",
      now: () => new Date("2026-11-05T00:00:00Z"),
      readItems: async () => {
        called = true;
        return fixtureItems;
      },
    },
  );
  assert.equal(called, true);
  await assert.rejects(
    runCli({ name: "show" }, { env: {}, readFile: async () => "", now: () => new Date() }),
    /VERCEL_TOKEN/,
  );
});

test("show in CI with no credentials at all names the read connection, not the write token", async () => {
  await assert.rejects(
    runCli(
      { name: "show" },
      {
        env: { CI: "true", DOCS_VERSIONS_GLOBAL_CONFIG: "" },
        readFile: async () => "",
        now: () => new Date(),
      },
    ),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes("DOCS_VERSIONS_GLOBAL_CONFIG") &&
      !error.message.includes("VERCEL_TOKEN"),
  );
});
