import { getReleasesHandler } from "../../lib/releases";

export const dynamic = "force-dynamic";

export function GET(): Promise<Response> {
  return getReleasesHandler()();
}
