import { llms } from "@/lib/llms";

// `/code-server/llms-full.txt`; see app/code-server/llms.txt.
export const { GET } = llms.section("code-server").full;
export const dynamic = "force-static";
