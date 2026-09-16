import { llms } from "@/lib/llms";

// `/@2.36/llms.txt`, for every version this build compiled that is not the
// root-served one — plus the root version's own `@<id>` segment, which the
// router accepts as a second address for the site root.
export const { GET, generateStaticParams } = llms.versionedIndex;
export const dynamic = "force-static";
