import { llms } from "@/lib/llms";

// `/llms.txt` for the root-served `latest` version. A build pass that compiled
// another version answers 404 here; the `latest` pass is stitched last, so the
// real file is the one that ships (the same ordering `api/search` relies on).
export const { GET } = llms.index;
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings).
export const dynamic = "force-static";
