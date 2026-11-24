import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { JSDOM } from "jsdom";
import { releaseBaseUrl } from "./config.mjs";
import { writeLocalPnpmfile } from "./lockfile.mjs";
import { serveDirectory } from "./serve.mjs";

const execFileAsync = promisify(execFile);
const LOCAL_ONLY = [".pnpmfile.cjs", "pnpm-lock.local.yaml", "node_modules"];

function cleanEnv(extra = {}) {
  const env = {};
  for (const name of ["PATH", "HOME", "TMPDIR"]) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  return { ...env, ...extra };
}

async function run(cmd, args, options) {
  try {
    return await execFileAsync(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...options });
  } catch (error) {
    throw new Error(
      `${cmd} ${args.join(" ")} failed in ${options.cwd}:\n${error.stdout ?? ""}${error.stderr ?? ""}`,
      { cause: error },
    );
  }
}

// pnpm 10's own checksum of a single pnpmfile; it changes with the local server's port.
const pnpmfileChecksum = (text) =>
  `sha256-${createHash("sha256").update(text.split("\r\n").join("\n")).digest("base64")}`;

async function copyKit(kitDir, dest) {
  await cp(kitDir, dest, {
    recursive: true,
    filter: (src) => !LOCAL_ONLY.includes(path.relative(kitDir, src)),
  });
  return dest;
}

// The published lockfile must satisfy the manifest on its own, with no pnpmfile.
export async function checkFinalizedLockfile(kitDir, scratchDir) {
  const finalized = await copyKit(kitDir, scratchDir);
  await run("pnpm", ["install", "--frozen-lockfile", "--lockfile-only", "--ignore-workspace"], {
    cwd: finalized,
    env: cleanEnv(),
  });
}

export async function smokeTestKit({ kitDir, assetsDir, version }) {
  const work = await mkdtemp(path.join(tmpdir(), "smoke-"));
  const server = await serveDirectory(assetsDir);
  try {
    const env = cleanEnv({ DOCS_VERSION: `v${version}` });
    const built = await copyKit(kitDir, path.join(work, "built"));
    await writeLocalPnpmfile(built, releaseBaseUrl(version), server.url);
    const local = await readFile(path.join(kitDir, "pnpm-lock.local.yaml"), "utf8");
    if (!/^pnpmfileChecksum: /m.test(local)) {
      throw new Error("pnpm-lock.local.yaml has no pnpmfileChecksum to update");
    }
    await writeFile(
      path.join(built, "pnpm-lock.yaml"),
      local
        .replace(/http:\/\/127\.0\.0\.1:\d+\//g, server.url)
        .replace(
          /^pnpmfileChecksum: .*$/m,
          `pnpmfileChecksum: ${pnpmfileChecksum(await readFile(path.join(built, ".pnpmfile.cjs"), "utf8"))}`,
        ),
    );
    await run("pnpm", ["install", "--frozen-lockfile", "--ignore-workspace"], { cwd: built, env });
    await run("pnpm", ["build"], { cwd: built, env });

    const html = await readFile(path.join(built, "out", "index.html"), "utf8").catch(() => {
      throw new Error("the kit's build wrote no out/index.html");
    });
    if (!new JSDOM(html).window.document.title.trim()) {
      throw new Error("the kit's out/index.html has an empty <title>");
    }
    // Imported here, once the packages it reads are built.
    const { findPlaygroundCode } =
      await import("../../offlinedocs/scripts/playground-check-helpers.mjs");
    const playground = await findPlaygroundCode(path.join(built, "out"));
    if (playground.length > 0) {
      throw new Error(
        `the kit's export ships API playground code: ${playground.map((hit) => hit.file).join(", ")}`,
      );
    }

    await checkFinalizedLockfile(kitDir, path.join(work, "finalized"));
  } finally {
    await server.close();
    await rm(work, { recursive: true, force: true });
  }
}
