import assert from "node:assert/strict";
import { test } from "node:test";
import { mirrorVersions } from "./mirror.mjs";

test("the mirror body is the assembled document without deployment URLs", () => {
  const { body, document } = mirrorVersions({
    items: {
      "line_2-37": {
        id: "2.37",
        label: "v2.37",
        ref: "release/2.37",
        sha: "22f4284f8fa67bc3af6fc38e0079616d39128566",
        deployment:
          "https://abc123.private.blob.vercel-storage.com/versions/2.37/22f4284f8fa67bc3af6fc38e0079616d39128566",
        publishedAt: "2026-09-05T09:00:00Z",
      },
      mainline: "2.37",
    },
    now: new Date("2026-09-05T10:00:00Z"),
  });
  assert.equal(document.schemaVersion, 1);
  assert.equal(document.mainline, "2.37");
  assert.equal(body, JSON.stringify(document));
  assert.equal(body.includes("blob.vercel-storage.com"), false);
});
