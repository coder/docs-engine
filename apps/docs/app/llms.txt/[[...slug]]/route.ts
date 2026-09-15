import { llms } from "@/lib/llms";

// `/llms.txt` for the root-served `latest` version. The optional catch-all
// generates only the empty slug, so a build with no root version (a non-root
// single-version publish, a non-latest build pass) emits no file at all rather
// than an empty one.
export const { GET, generateStaticParams } = llms.index;
export const dynamic = "force-static";
