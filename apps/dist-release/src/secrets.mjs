import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";

const run = promisify(execFile);
// gitleaks exits 1 on fatal errors as well as on leaks, so leaks get a code of their own.
const LEAKS_FOUND = 3;
const CONFIG = "[extend]\nuseDefault = true\n";

/**
 * Scan an unpacked package with gitleaks' built-in rules only. A finding names the rule, file and
 * line, never the matched text. A missing gitleaks fails the scan unless `required` is false.
 */
export async function findSecrets(dir, { command = "gitleaks", required = true } = {}) {
  const entries = await readdir(dir);
  if (entries.includes(".gitleaksignore")) {
    return [".gitleaksignore would suppress findings: .gitleaksignore"];
  }
  const work = await mkdtemp(path.join(tmpdir(), "gitleaks-"));
  const report = path.join(work, "report.json");
  const config = path.join(work, "gitleaks.toml");
  try {
    await writeFile(config, CONFIG);
    await run(
      command,
      [
        "dir",
        "--no-banner",
        "--redact",
        "--ignore-gitleaks-allow",
        "--config",
        config,
        "--gitleaks-ignore-path",
        work,
        "--exit-code",
        String(LEAKS_FOUND),
        "--report-format",
        "json",
        "--report-path",
        report,
        dir,
      ],
      { cwd: work, maxBuffer: 16 * 1024 * 1024 },
    );
    return [];
  } catch (error) {
    if (error.code === "ENOENT" && error.path === command) {
      if (required) return [`gitleaks is required but was not found on PATH (${command})`];
      console.warn(`secret scan skipped: gitleaks was not found on PATH (${command})`);
      return [];
    }
    if (error.code !== LEAKS_FOUND) {
      const stderr = stripVTControlCharacters(String(error.stderr ?? "")).trim();
      throw new Error(`gitleaks exited ${error.code}: ${stderr}`, { cause: error });
    }
    const findings = JSON.parse(await readFile(report, "utf8"));
    if (!findings.length) throw new Error("gitleaks reported leaks but wrote no findings");
    return findings.map(
      (f) => `secret (${f.RuleID}): ${path.relative(dir, f.File)}:${f.StartLine}`,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
