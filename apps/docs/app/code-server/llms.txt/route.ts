import { llms } from "@/lib/llms";

// `/code-server/llms.txt`: the code-server pages, which the root `llms.txt` leaves out.
export const { GET } = llms.section("code-server").index;
export const dynamic = "force-static";
