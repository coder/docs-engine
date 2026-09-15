import { llms } from "@/lib/llms";

// `/@2.36/llms.txt`, for every version this build compiled that is not the
// root-served one.
export const { GET, generateStaticParams } = llms.versionedIndex;
export const dynamic = "force-static";
