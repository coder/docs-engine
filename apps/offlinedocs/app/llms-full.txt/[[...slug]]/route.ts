import { llms } from "@/lib/llms";

// `/llms-full.txt`; the catch-all works as in app/llms.txt.
export const { GET, generateStaticParams } = llms.full;
export const dynamic = "force-static";
