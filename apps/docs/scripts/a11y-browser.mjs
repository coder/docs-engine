import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { resolveStaticFile } from "./a11y-axe-helpers.mjs";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

/** Serves a static export on a free local port, answering misses with its 404 page. */
export function serve(root) {
  const server = createServer(async (req, res) => {
    const direct = await resolveStaticFile(root, req.url ?? "/");
    const file = direct ?? (await resolveStaticFile(root, "/404"));
    res.writeHead(direct ? 200 : 404, {
      "content-type": TYPES[path.extname(file ?? "")] ?? "application/octet-stream",
    });
    if (file) createReadStream(file).pipe(res);
    else res.end();
  });
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })),
  );
}

export async function loadPlaywright(browsers = "chromium") {
  for (const name of [process.env.A11Y_PLAYWRIGHT, "playwright", "playwright-core"]) {
    if (!name) continue;
    try {
      return await import(name);
    } catch {}
  }
  throw new Error(
    `Playwright is not installed. Run pnpm install, then pnpm exec playwright install ${browsers}.`,
  );
}

export async function loadAxeSource(explicit) {
  const file = explicit ?? process.env.AXE_CORE_PATH;
  if (file) return readFile(file, "utf8");
  try {
    return await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
  } catch {
    throw new Error(
      "axe-core is not installed. Run pnpm install, pass --axe <path to axe.min.js>, or set AXE_CORE_PATH.",
    );
  }
}
