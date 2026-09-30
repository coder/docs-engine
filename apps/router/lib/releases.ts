import { fetchReleaseSchedule } from "@coder/docs-config";
import { createReleasesHandler } from "./releases-handler";

let handler: (() => Promise<Response>) | undefined;

/** One handler, and so one cached schedule, per isolate. */
export function getReleasesHandler(): () => Promise<Response> {
  handler ??= createReleasesHandler({
    load: () => fetchReleaseSchedule({ token: process.env.DOCS_GITHUB_TOKEN || undefined }),
  });
  return handler;
}
