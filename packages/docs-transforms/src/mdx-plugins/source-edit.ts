import { replaceSource } from "fumadocs-core/mdx-plugins/stringifier";

export type ReplaceSource = typeof replaceSource;
export type SourceFile = Parameters<ReplaceSource>[0];
export type SourceNode = Parameters<ReplaceSource>[1];

/**
 * This package's own copy of `replaceSource`, which edits only the Markdown
 * output of the copy of fumadocs-core it came from. A build whose
 * `fumadocs-mdx` runs against another copy passes its own.
 */
export const ownReplaceSource: ReplaceSource = replaceSource;
