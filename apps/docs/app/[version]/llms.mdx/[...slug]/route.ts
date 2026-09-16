import { llms } from "@/lib/llms";

// Every non-root version's Markdown twins: `/@2.36/llms.mdx/admin/users.md`.
// The version prefix comes first, before `llms.mdx`, so the router resolves
// the version from the leading segment and reads the file from that version's
// own archive prefix.
export const { GET, generateStaticParams } = llms.versionedMarkdown;
export const dynamic = "force-static";
