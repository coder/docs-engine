// Print the route of each REST API operation page the engine generates from a Swagger document.
import { readFile } from "node:fs/promises";
import { apiReferenceRoutes } from "@coder/docs-build";

/** One line per operation page, in document order: its route, a tab, then its method and path. */
export async function apiRouteLines(swagger) {
  const routes = await apiReferenceRoutes(swagger);
  return routes.map(({ route, method, path }) => `${route}\t${method.toUpperCase()} ${path}`);
}

if (process.argv[1]?.endsWith("api-routes.mjs")) {
  const [file, ...rest] = process.argv.slice(2);
  if (!file || rest.length > 0) {
    console.error("usage: node scripts/api-routes.mjs <swagger.json>");
    process.exit(2);
  }
  const lines = await apiRouteLines(JSON.parse(await readFile(file, "utf8")));
  process.stdout.write(lines.map((line) => `${line}\n`).join(""));
}
