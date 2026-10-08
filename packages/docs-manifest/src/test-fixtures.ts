import { DEV_KEY, MAINLINE_KEY, SUPPORT_KEY, lineKey, tagKey } from "./items.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const DEPLOYMENT = "https://coder-docs-versions-abc123-codercom.vercel.app";

export const fixtureItems: Record<string, unknown> = {
  [lineKey("2.37")]: {
    id: "2.37",
    label: "v2.37",
    ref: "release/2.37",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:15:00Z",
  },
  [lineKey("2.36")]: {
    id: "2.36",
    label: "v2.36",
    ref: "release/2.36",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:16:00Z",
  },
  [tagKey("2.36.4")]: {
    id: "2.36.4",
    line: "2.36",
    ref: "v2.36.4",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:17:00Z",
    releasedAt: "2026-08-28T17:02:11Z",
    releaseUrl: "https://github.com/coder/coder/releases/tag/v2.36.4",
  },
  [DEV_KEY]: {
    id: "main",
    ref: "main",
    sha: SHA,
    deployment: DEPLOYMENT,
    publishedAt: "2026-09-04T10:18:00Z",
  },
  [MAINLINE_KEY]: "2.37",
  [SUPPORT_KEY]: { "2.37": "mainline", "2.36": "stable" },
};

const VERSION_KEY = /^(line_|tag_|dev_)/;

/** The fixture with `layout` set on every version entry whose key `pick` accepts. */
export function withLayout(
  layout: string,
  pick: (key: string) => boolean = () => true,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fixtureItems).map(([key, value]) => [
      key,
      VERSION_KEY.test(key) && pick(key) && typeof value === "object" && value !== null
        ? { ...value, layout }
        : value,
    ]),
  );
}
