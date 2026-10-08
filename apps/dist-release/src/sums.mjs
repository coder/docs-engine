import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeSha256Sums(dir) {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".tgz")).sort();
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
