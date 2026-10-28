// Checks that every generated API code sample is already formatted the way
// its language's formatter formats it, and still parses: gofmt for Go, ruff
// format (Black's style) for Python, shfmt for the shell, and oxfmt with
// Prettier's defaults for JavaScript, plus shellcheck, sh -n, node --check and
// py_compile. The docs build never runs these tools; this proves the text it
// writes is what they would write. Defaults to the fixture document; pass
// --swagger <coder/coder's coderd/apidoc/swagger.json> to check a real one.
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { convertSwagger } from "@coder/docs-build";
import { codeSamples } from "@coder/docs-next/openapi/code-samples";

const run = promisify(execFile);
const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const oxfmt = path.join(appDir, "..", "..", "node_modules", ".bin", "oxfmt");
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
const EXTENSIONS = { curl: "sh", javascript: "mjs", python: "py", go: "go" };

function parseArgs(argv) {
  const options = { swagger: path.join(appDir, "fixtures", "openapi", "swagger.json") };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--swagger" && argv[i + 1]) options.swagger = argv[++i];
    else throw new Error(`Unknown flag ${argv[i]}`);
  }
  return options;
}

async function writeSamples(swagger, dir) {
  const { document } = await convertSwagger(swagger);
  let count = 0;
  for (const [route, item] of Object.entries(document.paths ?? {})) {
    for (const method of METHODS) {
      if (!item?.[method]) continue;
      const name = `${method}${route.replace(/[^\w]+/g, "_")}`;
      for (const sample of codeSamples(document, route, method)) {
        const folder = sample.id === "go" ? path.join(dir, "go", name) : path.join(dir, sample.id);
        await mkdir(folder, { recursive: true });
        const file = sample.id === "go" ? "main.go" : `${name}.${EXTENSIONS[sample.id]}`;
        await writeFile(path.join(folder, file), `${sample.source}\n`);
      }
      count++;
    }
  }
  return count;
}

const filesIn = async (dir) => (await readdir(dir)).map((file) => path.join(dir, file));

// A check fails when its command exits non-zero or prints anything for a clean run.
async function check(name, command, args, { quietWhenClean = false } = {}) {
  try {
    const { stdout } = await run(command, args, { maxBuffer: 64 * 1024 * 1024 });
    if (quietWhenClean && stdout.trim()) return `${name}:\n${stdout.trim()}`;
    return undefined;
  } catch (error) {
    if (error.code === "ENOENT") return `${name}: ${command} is not installed`;
    return `${name}:\n${`${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || error.message}`;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const swagger = JSON.parse(await readFile(options.swagger, "utf8"));
  const dir = await mkdtemp(path.join(tmpdir(), "code-samples-"));
  try {
    const count = await writeSamples(swagger, dir);
    const config = path.join(dir, "prettier-defaults.json");
    await writeFile(config, "{}\n");
    const shell = await filesIn(path.join(dir, "curl"));
    const python = await filesIn(path.join(dir, "python"));
    const javascript = await filesIn(path.join(dir, "javascript"));
    const failures = (
      await Promise.all([
        check("gofmt", "gofmt", ["-l", path.join(dir, "go")], { quietWhenClean: true }),
        check("ruff format", "ruff", [
          "format",
          "--check",
          "--diff",
          "--isolated",
          "--no-cache",
          ...python,
        ]),
        check("shfmt", "shfmt", ["-d", ...shell]),
        check("oxfmt (Prettier defaults)", oxfmt, ["-c", config, "--check", ...javascript]),
        check("shellcheck", "shellcheck", ["-s", "sh", ...shell]),
        ...shell.map((file) => check(`sh -n ${path.basename(file)}`, "sh", ["-n", file])),
        ...javascript.map((file) =>
          check(`node --check ${path.basename(file)}`, process.execPath, ["--check", file]),
        ),
        check("py_compile", "python3", ["-m", "py_compile", ...python]),
      ])
    ).filter(Boolean);
    for (const failure of failures) console.log(`FAIL  ${failure}`);
    console.log(`${count} operations, ${count * 4} samples: ${failures.length} failing checks.`);
    if (failures.length > 0) process.exitCode = 1;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

await main();
