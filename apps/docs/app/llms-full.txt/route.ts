import { llms } from "@/lib/llms";

// `/llms-full.txt` for the root-served `latest` version; the build-pass
// ordering works as in app/llms.txt.
export const { GET } = llms.full;
export const dynamic = "force-static";
