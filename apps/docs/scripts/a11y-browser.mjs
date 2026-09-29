import { createReadStream } from "node:fs";
import { createServer } from "node:http";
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
