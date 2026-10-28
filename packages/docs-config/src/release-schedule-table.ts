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

export const MINOR = /^(\d+)\.(\d+)$/;
export const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** One minor line of the schedule; `releaseScheduleRowSchema` validates it on the server. */
export interface ReleaseScheduleRow {
  minor: string;
  status: ReleaseStatus;
  esr: boolean;
  releasedAt: string | null;
  firstTag: string | null;
  latestTag: string | null;
}

/** The schedule document; `schemaVersion` is pinned so a future shape fails loudly. */
export interface ReleaseSchedule {
  schemaVersion: 1;
  generatedAt: string;
  rows: ReleaseScheduleRow[];
}

// The pattern behind zod 4's `z.iso.datetime({ offset: true })`.
const DATE = String.raw`(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))`;
const DATETIME = new RegExp(
  String.raw`^${DATE}T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|([+-](?:[01]\d|2[0-3]):[0-5]\d)))$`,
);

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isDatetime = (value: unknown): value is string =>
  typeof value === "string" && DATETIME.test(value);
const isTag = (value: unknown): value is string => typeof value === "string" && TAG.test(value);
const isStatus = (value: unknown): value is ReleaseStatus =>
  (RELEASE_STATUSES as readonly unknown[]).includes(value);

function readRow(value: unknown): ReleaseScheduleRow | null {
  if (!isObject(value)) return null;
  const { minor, status, esr, releasedAt, firstTag, latestTag } = value;
  if (typeof minor !== "string" || !MINOR.test(minor)) return null;
  if (!isStatus(status) || typeof esr !== "boolean") return null;
  if (releasedAt !== null && !isDatetime(releasedAt)) return null;
  if (firstTag !== null && !isTag(firstTag)) return null;
  if (latestTag !== null && !isTag(latestTag)) return null;
  return { minor, status, esr, releasedAt, firstTag, latestTag };
}

/**
 * A release schedule document, or null when it is malformed. It accepts and
 * returns exactly what `releaseScheduleSchema.safeParse` does, unknown keys
 * dropped, without bundling zod into the browser.
 */
export function readReleaseSchedule(value: unknown): ReleaseSchedule | null {
  if (!isObject(value)) return null;
  const { schemaVersion, generatedAt, rows } = value;
  if (schemaVersion !== 1 || !isDatetime(generatedAt)) return null;
  if (!Array.isArray(rows) || rows.length < 1) return null;
  const read: ReleaseScheduleRow[] = [];
  for (let index = 0; index < rows.length; index++) {
    const row = readRow(rows[index]);
    if (!row) return null;
    read.push(row);
  }
  return { schemaVersion, generatedAt, rows: read };
}

export const RELEASE_SCHEDULE_REPOSITORY = "coder/coder";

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
