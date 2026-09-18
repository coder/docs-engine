// Local preview of the real static export, including its production WASM CSP.
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve, sep } from "node:path";
import { contentTypeFor } from "./archive-layout-helpers.mjs";
import { normalizeBasePath } from "./single-version.mjs";

const appDir = resolve(import.meta.dirname, "..");
const root = resolve(appDir, "out");
const base = normalizeBasePath(process.env.DOCS_BASE_PATH);
const port = Number(process.env.DOCS_PREVIEW_PORT ?? 4174);
const config = JSON.parse(await readFile(resolve(appDir, "vercel.json"), "utf8"));
const headers = Object.fromEntries(config.headers[0].headers.map(({ key, value }) => [key, value]));
await stat(resolve(root, "index.html"));

createServer(async (req, res) => {
  try {
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405).end(); return; }
    const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (base && pathname !== base && !pathname.startsWith(`${base}/`)) {
      res.writeHead(404).end("Not found"); return;
    }
    const relative = pathname.slice(base.length).replace(/^\/+/, "");
    let file = resolve(root, relative);
    if (file !== root && !file.startsWith(`${root}${sep}`)) { res.writeHead(404).end(); return; }
    if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
    const info = await stat(file);
    res.writeHead(200, { ...headers, "Content-Type": contentTypeFor(file), "Content-Length": info.size });
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`Docs: http://127.0.0.1:${port}${base}/`));
