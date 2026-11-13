import type { TestContext } from "node:test";

/** Stubs `window.HockeyStack` for one test and returns the goals it records. */
export function stubHockeyStack(t: TestContext) {
  const goals: [string, Record<string, string>][] = [];
  window.HockeyStack = { goal: (name, properties) => goals.push([name, properties]) };
  t.after(() => {
    delete window.HockeyStack;
  });
  return goals;
}
