import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { needsGitleaks } from "./gitleaks-probe.mjs";
import { findSecrets } from "./secrets.mjs";
import { tempDir } from "./temp-dir.mjs";

// Built at run time so no secret-shaped string is committed.
const plantedKey = () => `AWS_ACCESS_KEY_ID=${["AKIA", "ABCDEFGHIJKLMNOP"].join("")}\n`;

function packageWith(name, body) {
  const dir = tempDir("secrets-");
  mkdirSync(path.join(dir, "dist"), { recursive: true });
  writeFileSync(path.join(dir, "dist", name), body);
  return dir;
}

// A stand-in for gitleaks that writes `report` to --report-path, prints `stderr` and exits `code`.
function fakeGitleaks({ code, report, stderr = "" }) {
  const file = path.join(tempDir("fake-gitleaks-"), "gitleaks");
  writeFileSync(
    file,
    [
      "#!/bin/sh",
      'while [ $# -gt 0 ]; do [ "$1" = --report-path ] && printf %s ' +
        `'${report}' > "$2"; shift; done`,
      `printf %s '${stderr}' >&2`,
      `exit ${code}`,
      "",
    ].join("\n"),
  );
  chmodSync(file, 0o755);
  return file;
}

// Runs the real gitleaks with extra arguments after ours.
function gitleaksWith(...extra) {
  const file = path.join(tempDir("gitleaks-wrapper-"), "gitleaks");
  writeFileSync(file, `#!/bin/sh\nexec gitleaks "$@" ${extra.join(" ")}\n`);
  chmodSync(file, 0o755);
  return file;
}

test("a missing gitleaks fails closed by default", async () => {
  const problems = await findSecrets(tempDir("secrets-"), {
    command: "gitleaks-is-not-installed",
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /gitleaks is required but was not found/);
});

test("a missing gitleaks is skipped, with a warning, only when the scan is optional", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const problems = await findSecrets(tempDir("secrets-"), {
    command: "gitleaks-is-not-installed",
    required: false,
  });
  assert.deepEqual(problems, []);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /secret scan skipped/);
});

test("a gitleaks failure that writes an empty report is an error, with its stderr", async () => {
  await assert.rejects(
    findSecrets(tempDir("secrets-"), {
      command: fakeGitleaks({ code: 1, report: "[]", stderr: "FTL timed out" }),
    }),
    /exited 1.*FTL timed out/s,
  );
});

test("the leaks exit code with no findings is an error, not a pass", async () => {
  await assert.rejects(
    findSecrets(tempDir("secrets-"), { command: fakeGitleaks({ code: 3, report: "[]" }) }),
    /no findings/,
  );
});

test("a directory that does not exist is an error, not a clean scan", async () => {
  await assert.rejects(
    findSecrets(path.join(tempDir("secrets-"), "missing"), {
      command: fakeGitleaks({ code: 0, report: "[]" }),
    }),
    /ENOENT/,
  );
});

test("a clean package has no findings", needsGitleaks, async () => {
  assert.deepEqual(await findSecrets(packageWith("index.js", "export {};\n")), []);
});

test("a planted secret is reported by rule and file without its value", needsGitleaks, async () => {
  const problems = await findSecrets(packageWith("config.env", plantedKey()));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /aws-access-token/);
  assert.match(problems[0], /config\.env/);
  assert.doesNotMatch(problems[0], /ABCDEFGHIJKLMNOP/);
});

test("a fatal gitleaks error is thrown with gitleaks' own message", needsGitleaks, async () => {
  await assert.rejects(
    findSecrets(packageWith("index.js", "export {};\n"), {
      command: gitleaksWith("--config", "/nonexistent/gitleaks.toml"),
    }),
    /unable to load gitleaks config/,
  );
});

test("an inline gitleaks:allow marker does not hide a secret", needsGitleaks, async () => {
  const [first, ...rest] = plantedKey().split("\n");
  const body = [`${first} # gitleaks:allow`, ...rest].join("\n");
  assert.deepEqual(await findSecrets(packageWith("config.env", body)), [
    "secret (aws-access-token): dist/config.env:1",
  ]);
});

test("a config named in the environment does not change the scan", needsGitleaks, async (t) => {
  const config = path.join(tempDir("secrets-"), "allow-all.toml");
  writeFileSync(config, "[allowlist]\npaths = ['''.*''']\n");
  for (const name of ["GITLEAKS_CONFIG", "GITLEAKS_CONFIG_TOML"]) {
    const saved = process.env[name];
    process.env[name] = name === "GITLEAKS_CONFIG" ? config : "[allowlist]\npaths = ['''.*''']\n";
    t.after(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
  }
  assert.deepEqual(await findSecrets(packageWith("config.env", plantedKey())), [
    "secret (aws-access-token): dist/config.env:1",
  ]);
});

test("a .gitleaksignore in the scanned directory fails the scan", async () => {
  const dir = packageWith("index.js", "export {};\n");
  writeFileSync(path.join(dir, ".gitleaksignore"), "");
  const problems = await findSecrets(dir, { command: fakeGitleaks({ code: 0, report: "[]" }) });
  assert.deepEqual(problems, [".gitleaksignore would suppress findings: .gitleaksignore"]);
});
