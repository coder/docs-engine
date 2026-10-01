"use client";

import {
  RELEASE_SCHEDULE_COLUMNS,
  type ReleaseSchedule,
  releaseScheduleAsOf,
  releaseScheduleDisplayRows,
  releaseScheduleSchema,
} from "@coder/docs-config";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";
import { ExternalLink } from "./external-link.js";

export interface ReleasesTableProps {
  /** The build-time schedule, as JSON: the MDX pipeline passes props as strings. */
  schedule: string;
  /** Where to refresh the schedule from; no refresh without one. */
  refreshUrl?: string;
  /** The same rows as a Markdown table, rendered only if `schedule` is unreadable. */
  children?: ReactNode;
  /** Test seam. */
  fetchImpl?: typeof fetch;
}

function readSchedule(value: unknown): ReleaseSchedule | null {
  const result = releaseScheduleSchema.safeParse(value);
  return result.success ? result.data : null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The Releases page's release schedule. It renders the schedule the page was
 * built with, then swaps in the router's fresher copy if one answers, so a
 * page built from an immutable tag still shows today's releases. A failed or
 * malformed refresh keeps the build-time table.
 */
export function ReleasesTable({
  schedule,
  refreshUrl,
  children,
  fetchImpl,
}: ReleasesTableProps): ReactElement {
  const [built] = useState(() => readSchedule(parseJson(schedule)));
  const [fresh, setFresh] = useState<ReleaseSchedule | null>(null);

  useEffect(() => {
    if (!refreshUrl) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    (fetchImpl ?? globalThis.fetch)(refreshUrl, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: unknown) => {
        const next = readSchedule(body);
        if (next && (!built || Date.parse(next.generatedAt) > Date.parse(built.generatedAt)))
          setFresh(next);
      })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [refreshUrl, fetchImpl, built]);

  const shown = fresh ?? built;
  if (!shown) return <>{children}</>;
  return (
    <>
      <div className="relative overflow-auto prose-no-margin my-6">
        <table>
          <thead>
            <tr>
              {RELEASE_SCHEDULE_COLUMNS.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {releaseScheduleDisplayRows(shown).map((row) => (
              <tr key={row.minor}>
                <td>
                  {row.releaseHref ? (
                    <ExternalLink href={row.releaseHref}>{row.minor}</ExternalLink>
                  ) : (
                    row.minor
                  )}
                </td>
                <td>{row.releaseDate}</td>
                <td>{row.status}</td>
                <td>
                  {row.latestHref && row.latestTag ? (
                    <ExternalLink href={row.latestHref}>{row.latestTag}</ExternalLink>
                  ) : (
                    "N/A"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>{releaseScheduleAsOf(shown)}</p>
    </>
  );
}
