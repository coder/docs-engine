import type { NextConfig } from "next";

const config: NextConfig = {
  // The version deployments own trailing-slash handling for their pages; the
  // router forwards paths exactly as they arrive.
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
};

export default config;
