import { createMDX } from "fumadocs-mdx/next";

const withMDX = createMDX();

export default withMDX({
  // A static, serverless bundle: no live search route, no ISR. `next build`
  // sets NODE_ENV=production, so builds always export; `next dev` stays a
  // normal dev server.
  output: process.env.NODE_ENV === "production" ? "export" : undefined,
  trailingSlash: true,
  images: { unoptimized: true },
});
