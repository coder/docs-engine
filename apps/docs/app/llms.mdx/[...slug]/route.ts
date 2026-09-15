import { llms } from "@/lib/llms";

// The root-served `latest` version's Markdown twins, one file per page:
// `/llms.mdx/admin/users.md`. Plain text, never HTML — refer to
// packages/docs-next/src/llms.ts.
export const { GET, generateStaticParams } = llms.markdown;
// Statically analyzable segment config (Turbopack rejects re-exported
// bindings); a static export prerenders every twin it generates.
export const dynamic = "force-static";
