import type { NextConfig } from "next";

// With a deployment id, Next stamps it on RSC responses and the docs client, built without one, rejects every payload it proxies.
// biome-ignore lint/performance/noDelete: assigning to process.env stringifies the value ("undefined" is still set); only delete unsets it.
delete process.env.NEXT_DEPLOYMENT_ID;

const config: NextConfig = {
  // Empty, not unset: with Skew Protection on, Vercel's adapter fills an unset deploymentId from VERCEL_DEPLOYMENT_ID.
  deploymentId: "",
  // The version deployments own trailing-slash handling for their pages; the
  // router forwards paths exactly as they arrive.
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
};

export default config;
