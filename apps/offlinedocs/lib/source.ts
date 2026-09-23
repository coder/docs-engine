import { docs } from "@/.source/server";
import { stateBadgesPlugin } from "@coder/docs-next";
import { loader } from "fumadocs-core/source";

export const source = loader({
  baseUrl: "/",
  source: docs.toFumadocsSource(),
  plugins: [stateBadgesPlugin()],
});
