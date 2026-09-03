import assert from "node:assert/strict";
import test from "node:test";
import { experimentDisplayName, parseExperiments } from "./experiments.js";

const doc = {
  schemaVersion: 1,
  experiments: [
    {
      id: "mcp-server-http",
      displayName: "MCP HTTP Server",
      description: "Enables it.",
      safe: false,
    },
    { id: "example", displayName: "Example", description: "", safe: true },
  ],
};

test("parseExperiments accepts the generated document and keeps its order", () => {
  const experiments = parseExperiments(doc);
  assert.deepEqual(
    experiments.map((e) => e.id),
    ["mcp-server-http", "example"],
  );
  assert.equal(experiments[1]?.safe, true);
});

test("parseExperiments rejects an unknown schema version and a malformed entry", () => {
  assert.throws(() => parseExperiments({ ...doc, schemaVersion: 2 }), /schemaVersion/);
  assert.throws(
    () =>
      parseExperiments({
        schemaVersion: 1,
        experiments: [{ id: "", displayName: "x", description: "", safe: false }],
      }),
    /experiments\.0\.id/,
  );
});

test("experimentDisplayName falls back to the flag id", () => {
  const experiments = parseExperiments(doc);
  assert.equal(experimentDisplayName(experiments, "mcp-server-http"), "MCP HTTP Server");
  assert.equal(experimentDisplayName(experiments, "unknown-flag"), "unknown-flag");
});
