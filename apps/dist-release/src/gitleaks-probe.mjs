import { spawnSync } from "node:child_process";

const hasGitleaks = spawnSync("gitleaks", ["version"]).status === 0;

// In CI a missing gitleaks fails these tests rather than skipping them.
export const needsGitleaks = {
  skip: hasGitleaks || process.env.CI ? false : "gitleaks is not on PATH",
};
