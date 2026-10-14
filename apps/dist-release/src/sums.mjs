import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeSha256Sums(dir, expectedNames) {
  const files = (await readdir(dir)).sort();
  const problems = [
    ...files.filter((f) => !expectedNames.includes(f)).map((f) => `unexpected: ${f}`),
    ...expectedNames.filter((f) => !files.includes(f)).map((f) => `missing: ${f}`),
  ];
  if (problems.length) throw new Error(`${dir}:\n  ${problems.join("\n  ")}`);
  let body = "";
  for (const f of files) {
    body += `${createHash("sha256")
      .update(await readFile(path.join(dir, f)))
      .digest("hex")}  ${f}\n`;
  }
  const out = path.join(dir, "SHA256SUMS");
  await writeFile(out, body);
  return out;
}
