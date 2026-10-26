import { z } from "zod";

/**
 * Where a minor line sits in Coder's release channels. `extended` is an ESR
 * line that is past its standard support window but still inside its ESR one;
 * an ESR line that still holds a standard channel keeps that channel and sets
 * `esr` instead.
 * `pending` is a released minor above mainline that no channel has been
 * promoted to yet.
 */
export const RELEASE_STATUSES = [
  "mainline",
  "pending",
  "stable",
  "security",
  "extended",
  "unsupported",
  "unreleased",
] as const;

export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

const MINOR = /^(\d+)\.(\d+)$/;
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

export const releaseScheduleRowSchema = z.object({
  minor: z.string().regex(MINOR),
  status: z.enum(RELEASE_STATUSES),
  esr: z.boolean(),
  releasedAt: z.iso.datetime({ offset: true }).nullable(),
  firstTag: z.string().regex(TAG).nullable(),
  latestTag: z.string().regex(TAG).nullable(),
});

export type ReleaseScheduleRow = z.infer<typeof releaseScheduleRowSchema>;

/** The document shape; `schemaVersion` is pinned so a future shape fails loudly. */
export const releaseScheduleSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.iso.datetime({ offset: true }),
  rows: z.array(releaseScheduleRowSchema).min(1),
});

export type ReleaseSchedule = z.infer<typeof releaseScheduleSchema>;

/** Parse a release schedule document, throwing with the path of the first problem. */
export function parseReleaseSchedule(input: unknown): ReleaseSchedule {
  const result = releaseScheduleSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? issue.path.join(".") : "document";
    throw new Error(
      `@coder/docs-config: invalid release schedule: ${at}: ${issue?.message ?? "unknown error"}`,
    );
  }
  return result.data;
}

/** The fields of a GitHub REST release object the schedule reads. */
export interface GitHubRelease {
  tag_name: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
}

/** How long an ESR line is supported, measured from its first GA release. */
export const ESR_SUPPORT_DAYS = 365;

/** How many minors below security support the schedule lists as unsupported. */
export const UNSUPPORTED_ROWS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Parse coder/coder's `scripts/release_channels/esr_versions.txt`: one
 * `major.minor` per line, with blank lines and `#` comments ignored. Any other
 * line throws, so a malformed file cannot silently drop an ESR.
 */
export function parseEsrVersions(text: string): Set<string> {
  const minors = new Set<string>();
  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (!MINOR.test(line)) {
      throw new Error(
        `@coder/docs-config: invalid esr_versions.txt line ${index + 1}: ${JSON.stringify(line)}`,
      );
    }
    minors.add(line);
  }
  return minors;
}

interface MinorLine {
  major: number;
  minor: number;
  first: { patch: number; tag: string; publishedAt: string | null };
  latest: { patch: number; tag: string };
}

function parseTag(tag: string): [number, number, number] | null {
  const match = TAG.exec(tag);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function groupByMinor(releases: readonly GitHubRelease[]): Map<string, MinorLine> {
  const lines = new Map<string, MinorLine>();
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const parsed = parseTag(release.tag_name);
    if (!parsed) continue;
    const [major, minor, patch] = parsed;
    const key = `${major}.${minor}`;
    const line = lines.get(key);
    if (!line) {
      lines.set(key, {
        major,
        minor,
        first: { patch, tag: release.tag_name, publishedAt: release.published_at },
        latest: { patch, tag: release.tag_name },
      });
      continue;
    }
    if (patch < line.first.patch) {
      line.first = { patch, tag: release.tag_name, publishedAt: release.published_at };
    }
    if (patch > line.latest.patch) line.latest = { patch, tag: release.tag_name };
  }
  return lines;
}

export interface BuildReleaseScheduleInput {
  /** Every release GitHub lists, newest first or in any order. */
  releases: readonly GitHubRelease[];
  /** The tag GitHub marks as the latest release, which Coder sets to stable. */
  latestTag: string;
  /** Designated ESR minors, from `parseEsrVersions`. */
  esrMinors: ReadonlySet<string>;
  now: Date;
}

/**
 * The release schedule: every ESR still inside its support window, the
 * unsupported minors below security support, security support, stable,
 * mainline, any released minors above mainline, and the next minor, oldest
 * first. Stable is the minor of GitHub's latest release; mainline and security
 * support are the released minor lines either side of it, ordered by major then
 * minor, so a new major's `.0` follows the previous major's last minor.
 * A released minor above mainline is `pending`: it exists, but no channel has
 * been promoted to it yet, so it holds none.
 */
export function buildReleaseSchedule(input: BuildReleaseScheduleInput): ReleaseSchedule {
  const lines = groupByMinor(input.releases);
  const stableTag = parseTag(input.latestTag);
  if (!stableTag) {
    throw new Error(`@coder/docs-config: latest release ${input.latestTag} is not a vX.Y.Z tag`);
  }
  const stableKey = `${stableTag[0]}.${stableTag[1]}`;
  const released = [...lines.entries()]
    .sort(([, a], [, b]) => a.major - b.major || a.minor - b.minor)
    .map(([key]) => key);
  const stable = released.indexOf(stableKey);
  if (stable === -1) {
    throw new Error(`@coder/docs-config: latest release ${input.latestTag} is not in the list`);
  }

  const esrActive = (key: string): boolean => {
    const publishedAt = lines.get(key)?.first.publishedAt;
    if (!input.esrMinors.has(key) || !publishedAt) return false;
    return Date.parse(publishedAt) + ESR_SUPPORT_DAYS * DAY_MS > input.now.getTime();
  };
  const row = (key: string, status: ReleaseStatus): ReleaseScheduleRow => {
    const line = lines.get(key);
    const esr = status !== "unreleased" && esrActive(key);
    return {
      minor: key,
      status: esr && status === "unsupported" ? "extended" : status,
      esr,
      releasedAt: line?.first.publishedAt ?? null,
      firstTag: line?.first.tag ?? null,
      latestTag: line?.latest.tag ?? null,
    };
  };

  const oldest = Math.max(0, stable - 1 - UNSUPPORTED_ROWS);
  const rows: ReleaseScheduleRow[] = [];
  for (const key of released.slice(0, oldest)) {
    if (esrActive(key)) rows.push(row(key, "extended"));
  }
  released.slice(oldest).forEach((key, offset) => {
    const position = oldest + offset - stable;
    if (position >= 2) rows.push(row(key, "pending"));
    else if (position === 1) rows.push(row(key, "mainline"));
    else if (position === 0) rows.push(row(key, "stable"));
    else if (position === -1) rows.push(row(key, "security"));
    else rows.push(row(key, "unsupported"));
  });
  const [newestMajor, newestMinor] = (released.at(-1) as string).split(".").map(Number);
  rows.push(row(`${newestMajor}.${Number(newestMinor) + 1}`, "unreleased"));

  return { schemaVersion: 1, generatedAt: input.now.toISOString(), rows };
}

export interface FetchReleaseScheduleOptions {
  /** A GitHub token; public data needs none, but anonymous requests share a small rate limit. */
  token?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Per-request timeout. */
  timeoutMs?: number;
}

export const RELEASE_SCHEDULE_REPOSITORY = "coder/coder";
export const ESR_VERSIONS_PATH = "scripts/release_channels/esr_versions.txt";

const GITHUB_API = "https://api.github.com";
const PER_PAGE = 100;
const MAX_PAGES = 10;
// Far enough back to reach the first release of every ESR still in its window.
const LOOKBACK_DAYS = ESR_SUPPORT_DAYS + 35;

/**
 * What a 403 or 429 needs to be diagnosed: whether the request carried a
 * token, and the rate limit headers GitHub sent. Never the token itself.
 */
function refusalDetail(response: Response, authenticated: boolean): string {
  if (response.status !== 403 && response.status !== 429) return "";
  const parts = [authenticated ? "authenticated request" : "anonymous request"];
  for (const name of ["x-ratelimit-remaining", "x-ratelimit-reset"]) {
    const value = response.headers.get(name);
    if (value !== null) parts.push(`${name}=${value}`);
  }
  return ` (${parts.join("; ")})`;
}

/**
 * Fetch the schedule from the GitHub REST API: the releases, the latest
 * release, and the ESR list on the default branch. Throws on any failed
 * request or malformed answer; the caller decides whether to fall back.
 */
export async function fetchReleaseSchedule(
  options: FetchReleaseScheduleOptions = {},
): Promise<ReleaseSchedule> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = (options.now ?? (() => new Date()))();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const base = `${GITHUB_API}/repos/${RELEASE_SCHEDULE_REPOSITORY}`;
  const request = async (url: string, accept: string): Promise<Response> => {
    const headers: Record<string, string> = {
      accept,
      "x-github-api-version": "2022-11-28",
      "user-agent": "coder-docs-engine",
    };
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) {
      throw new Error(
        `@coder/docs-config: GET ${url} answered ${response.status}${refusalDetail(response, Boolean(options.token))}`,
      );
    }
    return response;
  };
  const json = (url: string) => request(url, "application/vnd.github+json").then((r) => r.json());

  const releases = async (): Promise<GitHubRelease[]> => {
    const cutoff = now.getTime() - LOOKBACK_DAYS * DAY_MS;
    const all: GitHubRelease[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const batch: unknown = await json(`${base}/releases?per_page=${PER_PAGE}&page=${page}`);
      if (!Array.isArray(batch)) throw new Error("@coder/docs-config: releases is not a list");
      all.push(...(batch as GitHubRelease[]));
      const oldest = batch.at(-1) as GitHubRelease | undefined;
      if (batch.length < PER_PAGE) break;
      if (oldest?.published_at && Date.parse(oldest.published_at) < cutoff) break;
    }
    return all;
  };

  const [list, latest, esrText] = await Promise.all([
    releases(),
    json(`${base}/releases/latest`) as Promise<{ tag_name?: unknown }>,
    request(
      `${base}/contents/${ESR_VERSIONS_PATH}?ref=main`,
      "application/vnd.github.raw+json",
    ).then((r) => r.text()),
  ]);
  if (typeof latest.tag_name !== "string") {
    throw new Error("@coder/docs-config: the latest release has no tag");
  }
  return buildReleaseSchedule({
    releases: list,
    latestTag: latest.tag_name,
    esrMinors: parseEsrVersions(esrText),
    now,
  });
}

const STATUS_LABELS: Record<ReleaseStatus, string> = {
  mainline: "Mainline",
  pending: "Development",
  stable: "Stable",
  security: "Security Support",
  extended: "Extended Support Release",
  unsupported: "Not Supported",
  unreleased: "Not Released",
};

/** The table's column headings, in order. */
export const RELEASE_SCHEDULE_COLUMNS = [
  "Release name",
  "Release Date",
  "Status",
  "Latest Release",
] as const;

/** One table row as readers see it. */
export interface ReleaseScheduleDisplayRow {
  minor: string;
  /** The GitHub release notes of the minor's first release. */
  releaseHref: string | null;
  releaseDate: string;
  status: string;
  latestTag: string | null;
  latestHref: string | null;
}

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  year: "numeric",
  month: "long",
  day: "2-digit",
});

/** A date as the schedule shows it, in UTC: `September 01, 2026`. */
export function formatReleaseDate(iso: string): string {
  return DATE_FORMAT.format(new Date(iso));
}

function releaseUrl(tag: string): string {
  return `https://github.com/${RELEASE_SCHEDULE_REPOSITORY}/releases/tag/${tag}`;
}

/** The schedule's rows as readers see them, shared by every renderer. */
export function releaseScheduleDisplayRows(schedule: ReleaseSchedule): ReleaseScheduleDisplayRow[] {
  return schedule.rows.map((row) => {
    const label = STATUS_LABELS[row.status];
    const channel =
      row.status === "mainline" || row.status === "stable" || row.status === "security";
    return {
      minor: row.minor,
      releaseHref: row.firstTag ? releaseUrl(row.firstTag) : null,
      releaseDate: row.releasedAt ? formatReleaseDate(row.releasedAt) : "",
      status: row.esr && channel ? `${label} (ESR)` : label,
      latestTag: row.latestTag,
      latestHref: row.latestTag ? releaseUrl(row.latestTag) : null,
    };
  });
}

/** The line under the table that says how fresh it is. */
export function releaseScheduleAsOf(schedule: ReleaseSchedule): string {
  return `Release data from GitHub as of ${formatReleaseDate(schedule.generatedAt)}.`;
}
