import { llms } from "@/lib/llms";

// Every non-root version's Markdown twins, staged at
// `/@2.36/llms.mdx/admin/users.md` and relocated by the build to
// `/@2.36/admin/users.md`. The version prefix comes first, so the router
// resolves the version from the leading segment and reads the file from that
// version's own archive prefix.
export const { GET, generateStaticParams } = llms.versionedMarkdown;
export const dynamic = "force-static";
