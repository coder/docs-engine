// Prints the pinned coder/code-server commit as `ref=<sha>`, for a workflow's $GITHUB_OUTPUT.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readCodeServerPin } from "./code-server-docs.mjs";

const appDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { ref } = await readCodeServerPin(appDir);
console.log(`ref=${ref}`);
