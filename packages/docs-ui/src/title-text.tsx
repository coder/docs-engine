import { isCodeTitle, stripCodeTitle } from "@coder/docs-config/client";
import type { ReactNode } from "react";

/**
 * A title as rich UI shows it. A code title (`` `coder oauth2-provider dcr
 * disable` ``; see `isCodeTitle`) renders as `<code>`, so a literal CLI
 * command reads as one wherever a title is shown: the page heading, the
 * sidebar, breadcrumbs, and the prev/next footer. Any other title renders as
 * plain text, unchanged.
 *
 * A plain-text consumer (the `<title>` tag, Open Graph/Twitter tags, the
 * search index, the llms/.md corpus, an aria-label) must use
 * `stripCodeTitle` instead: this component's output is a `ReactNode`, never
 * a string, so it cannot serve those.
 */
export function TitleText({ title }: { title: string | undefined }): ReactNode {
  return title !== undefined && isCodeTitle(title) ? <code>{stripCodeTitle(title)}</code> : title;
}
