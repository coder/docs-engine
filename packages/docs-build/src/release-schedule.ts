import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchReleaseSchedule, type ReleaseSchedule } from "@coder/docs-config";

export interface WriteReleaseScheduleOptions {
  /** The JSON file the app's `source.config.ts` imports. */
  outFile: string;
  /** A GitHub token for the fetch; optional, but anonymous requests share a small limit. */
  token?: string;
  /** Fail the build when the fetch fails, instead of writing `null`. */
  required?: boolean;
  /** Write this instead of fetching: a fixture schedule, or `null` for none. */
  schedule?: ReleaseSchedule | null;
  /** Test seam. */
  fetchImpl?: typeof fetch;
}

/**
 * Fetch the release schedule once for a build and write it for the compile.
 * A failed fetch writes `null`, so the Releases page renders its authored
 * fallback, unless `required` is set, when it throws.
 */
export async function writeReleaseSchedule(
  options: WriteReleaseScheduleOptions,
): Promise<ReleaseSchedule | null> {
  let schedule: ReleaseSchedule | null = options.schedule ?? null;
  if (options.schedule === undefined) {
    try {
      schedule = await fetchReleaseSchedule({ token: options.token, fetchImpl: options.fetchImpl });
    } catch (error) {
      if (options.required) throw error;
      console.warn(
        `[sync] release schedule unavailable, the Releases page will show its fallback: ${String(error)}`,
      );
    }
  }
  await mkdir(path.dirname(options.outFile), { recursive: true });
  await writeFile(options.outFile, `${JSON.stringify(schedule)}\n`);
  return schedule;
}
