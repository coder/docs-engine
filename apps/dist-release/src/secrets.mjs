import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
// gitleaks exits 1 when it finds a leak, and 2 or more when it fails to run.
const LEAKS_FOUND = 1;

/**
 * Scan an unpacked package with gitleaks. A finding names the rule, file and line but never the
 * matched text. Without gitleaks on PATH, a required scan fails and an optional one is skipped.
 */
export async function findSecrets(dir, { command = "gitleaks", required = false } = {}) {
  const work = await mkdtemp(path.join(tmpdir(), "gitleaks-"));
  const report = path.join(work, "report.json");
  try {
    await run(
      command,
      ["dir", "--no-banner", "--redact", "--report-format", "json", "--report-path", report, dir],
      { maxBuffer: 16 * 1024 * 1024 },
    );
    return [];
  } catch (error) {
    if (error.code === "ENOENT") {
      return required ? [`gitleaks is required but was not found on PATH (${command})`] : [];
    }
    if (error.code !== LEAKS_FOUND) throw error;
    const findings = JSON.parse(await readFile(report, "utf8"));
    return findings.map(
      (f) => `secret (${f.RuleID}): ${path.relative(dir, f.File)}:${f.StartLine}`,
    );
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
