import { llms } from "@/lib/llms";

// `/llms-full.txt` for the root-served `latest` version; the catch-all works
// as in app/llms.txt.
export const { GET, generateStaticParams } = llms.full;
export const dynamic = "force-static";
