import { createGitHubTokenResolver, fetchReleaseSchedule } from "@coder/docs-config";
import { createReleasesHandler } from "./releases-handler";

let handler: (() => Promise<Response>) | undefined;

/** One handler, and so one cached schedule and GitHub token, per isolate. */
export function getReleasesHandler(): () => Promise<Response> {
  if (!handler) {
    const githubToken = createGitHubTokenResolver({
      log: (message) => console.warn(`docs-router: ${message}`),
    });
    handler = createReleasesHandler({
      load: async () => fetchReleaseSchedule({ token: (await githubToken()).token }),
    });
  }
  return handler;
}
