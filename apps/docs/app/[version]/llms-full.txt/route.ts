import { llms } from "@/lib/llms";

// `/@2.36/llms-full.txt`; the version set works as in
// app/[version]/llms.txt.
export const { GET, generateStaticParams } = llms.versionedFull;
export const dynamic = "force-static";
