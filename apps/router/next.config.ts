import type { NextConfig } from "next";

// With a deployment id, Next stamps it on RSC responses and the docs client, built without one, rejects every payload it proxies.
// Assigning undefined to process.env stores the string "undefined"; only delete unsets it.
delete process.env.NEXT_DEPLOYMENT_ID;

const config: NextConfig = {
  // Empty, not unset: with Skew Protection on, Vercel's adapter fills an unset deploymentId from VERCEL_DEPLOYMENT_ID.
  deploymentId: "",
  // coder.com strips trailing slashes in front of the router, so a redirect
  // adding one back would loop; the archive handler serves both forms.
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
};

export default config;
