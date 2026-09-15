import { llms } from "@/lib/llms";

// `/llms.txt`. The optional catch-all generates only the empty slug, the one
// shape this route serves.
export const { GET, generateStaticParams } = llms.index;
export const dynamic = "force-static";
