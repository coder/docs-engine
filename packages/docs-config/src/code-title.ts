/**
 * A title that is a single command or identifier wrapped in one pair of
 * backticks, e.g. `` `coder oauth2-provider dcr disable` ``. The CLI
 * reference hierarchy titles every page and folder this way so a renderer can
 * tell a literal command name from ordinary prose, without a general Markdown
 * renderer for titles.
 */
const CODE_TITLE = /^`[^`]+`$/;

/** Whether `title` is a code title (see the module docstring). */
export function isCodeTitle(title: string): boolean {
  return CODE_TITLE.test(title);
}

/**
 * `title` with its wrapping backticks removed, for a plain-text consumer: the
 * `<title>` tag, Open Graph/Twitter tags, the search index, the llms/.md
 * corpus, an aria-label. Returns `title` unchanged when it is not a code
 * title.
 */
export function stripCodeTitle(title: string): string {
  return isCodeTitle(title) ? title.slice(1, -1) : title;
}
