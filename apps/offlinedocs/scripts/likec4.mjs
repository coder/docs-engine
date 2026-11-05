// Generate the LikeC4 web component bundle that `<LikeC4View>` loads.
//
// A corpus opts in by committing a LikeC4 model under `docs/diagrams/*.c4`;
// pages then reference its views with a `<div data-likec4-view="<id>">`
// marker (refer to @coder/docs-transforms' remark-likec4-view). The bundle is
// a same-origin static script, so the docs CSP (`script-src 'self'`) admits it.
//
// The model is corpus content and therefore untrusted. It is only parsed and
// laid out by the pinned LikeC4 CLI, never executed, and the CLI runs with a
// minimal environment so no token or API key in the build's environment
// reaches it (LikeC4 also enables optional AI features when it finds one).
import { execFile } from "node:child_process";
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Where the bundle is written, relative to `public/`; `<LikeC4View>` loads it from here. */
export const LIKEC4_BUNDLE_PATH = "likec4/likec4-views.js";

/**
 * Write `public/likec4/likec4-views.js` from `<docsRoot>/diagrams/*.c4`, or
 * remove any stale bundle when the corpus has no model. Returns the number of
 * model files compiled (0 when there is nothing to do).
 */
export async function buildLikeC4Bundle({ docsRoot, publicDir }) {
  const outFile = path.join(publicDir, LIKEC4_BUNDLE_PATH);
  await rm(path.dirname(outFile), { recursive: true, force: true });
  if (!docsRoot) return 0;
  const modelDir = path.join(docsRoot, "diagrams");
  const entries = await readdir(modelDir, { withFileTypes: true }).catch(() => []);
  // Regular files only: a symbolic link could pull files from outside the corpus.
  const models = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".c4"));
  if (models.length === 0) return 0;
  await mkdir(path.dirname(outFile), { recursive: true });
  const cli = path.join(appDir, "node_modules", ".bin", "likec4");
  await run(cli, ["codegen", "webcomponent", modelDir, "--no-use-dot", "--outfile", outFile], {
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
    maxBuffer: 16 * 1024 * 1024,
  });
  return models.length;
}
