import type { TestContext } from "node:test";

type Consent = "ACCEPT" | "DENY" | "NOT_CHOSEN" | "absent" | "throws";

/** Stubs `window.HockeyStack` and Osano's analytics consent for one test and returns the goals recorded. */
export function stubHockeyStack(t: TestContext, consent: Consent = "ACCEPT") {
  const goals: [string, unknown][] = [];
  window.HockeyStack = {
    goal: (name: string, properties: unknown) => goals.push([name, properties]),
  };
  if (consent === "throws") {
    window.Osano = {
      cm: {
        getConsent: () => {
          throw new Error("consent unavailable");
        },
      },
    };
  } else if (consent !== "absent") {
    window.Osano = { cm: { getConsent: () => ({ ANALYTICS: consent, MARKETING: "ACCEPT" }) } };
  }
  t.after(() => {
    delete window.HockeyStack;
    delete window.Osano;
  });
  return goals;
}
