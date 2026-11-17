import assert from "node:assert/strict";
import { test } from "node:test";

import { reservedAssetReason, reservedRouteReason } from "./reserved-routes.js";

test("a page under an app route says the app writes it", () => {
  assert.equal(
    reservedRouteReason("api/search", ["code-server"]),
    "the route is under /api/search, which the app writes itself",
  );
});

test("an asset under an app route says the app writes it", () => {
  assert.equal(
    reservedAssetReason("_next/static/x.svg", ["code-server"]),
    "the path is under /_next, which the app writes itself",
  );
});

test("a page under an extra reserved route says another docs source owns it", () => {
  assert.equal(
    reservedRouteReason("Code-Server/install", ["code-server"]),
    "the route is under /code-server, which another docs source owns",
  );
});

test("an asset under an extra reserved route says another docs source owns it", () => {
  assert.equal(
    reservedAssetReason("code-server/llms.txt", ["code-server"]),
    "the path is under /code-server, which another docs source owns",
  );
});
