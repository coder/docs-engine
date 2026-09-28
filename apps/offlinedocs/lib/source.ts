import { navTitlePlugin, stateBadgesPlugin } from "@coder/docs-next";
import { loader } from "fumadocs-core/source";

// The generated collection stays below the package imports, as in
// apps/docs/lib/sources.ts: the order Turbopack meets these imports in decides
// whether the route handlers share one server root chunk for the corpus or
// each get their own copy. The blank line keeps Biome's import sorting from
// moving it back up.
import { docs } from "@/.source/server";

export const source = loader({
  baseUrl: "/",
  source: docs.toFumadocsSource(),
  plugins: [navTitlePlugin(), stateBadgesPlugin()],
});
