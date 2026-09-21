/**
 * The links behind the page's "Open in ..." dropdown, as pure string work over
 * one absolute page URL.
 *
 * The assistant items each carry a prompt that names the page's Markdown twin
 * by its full URL: the twin is the clean post-rendered text the site already
 * publishes, so an assistant fetching it gets the content without the page
 * shell. The twin is resolved against the page URL,
 * so the URL has to be the one a reader is actually looking at — including any
 * base path the site is mounted under. Next's router pathname omits the
 * configured `basePath`, so nothing here derives the URL from the router; the
 * caller reads `window.location` in the browser and hands the result in. That
 * keeps every URL decision in this module, where it is unit tested, and keeps
 * the component that calls it to markup.
 */

/** One item in the dropdown. */
export interface ViewOptionLink {
  /** Label shown in the dropdown. */
  title: string;
  /** Absolute URL the item opens. */
  href: string;
  /**
   * Whether following the item leaves the docs: every assistant and the source
   * on GitHub do, the markdown twin does not. The dropdown marks the items
   * that do.
   *
   * Every item opens in a new tab, so this is not "opens a new tab" — that
   * would be true of all of them and the mark would say nothing. Fumadocs'
   * own dropdown marks every item for exactly that reason; marking only the
   * ones that leave makes the glyph carry information.
   */
  external: boolean;
}

export interface ViewOptionLinksInput {
  /** The page's own absolute URL, with no query string and no fragment. */
  pageUrl: string;
  /** The page's markdown twin, root-relative and carrying the base path. */
  markdownUrl: string;
  /** The page's source file on GitHub; the item is omitted without one. */
  githubUrl?: string;
}

/**
 * The page URL the prompts name, from a full `window.location.href`: the same
 * document with its query string and fragment cleared, so two readers who
 * arrived through different search or anchor links produce the same prompt and
 * neither leaks their query back out to an assistant.
 */
export function pageUrlFrom(href: string): string {
  const url = new URL(href);
  url.search = "";
  url.hash = "";
  return url.href;
}

/**
 * The dropdown's items, in display order: the markdown twin first, then the
 * assistants, then the source file on GitHub when the page has one.
 */
export function viewOptionLinks({
  pageUrl,
  markdownUrl,
  githubUrl,
}: ViewOptionLinksInput): ViewOptionLink[] {
  // Resolved against the page rather than passed through, so the item is an
  // absolute URL like every other one here even though the caller only knows
  // the twin as a root-relative path.
  const markdownHref = new URL(markdownUrl, pageUrl).href;
  // The assistants read the twin, not the HTML page: it is the same content
  // as clean Markdown, with every link carrying the base path.
  const prompt = `Read ${markdownHref}, I want to ask questions about it.`;
  const links: ViewOptionLink[] = [
    { title: "View as Markdown", href: markdownHref, external: false },
    {
      title: "Open in Scira AI",
      href: `https://scira.ai/?${new URLSearchParams({ q: prompt })}`,
      external: true,
    },
    {
      title: "Open in ChatGPT",
      href: `https://chatgpt.com/?${new URLSearchParams({ prompt, hints: "search" })}`,
      external: true,
    },
    {
      title: "Open in Claude",
      href: `https://claude.ai/new?${new URLSearchParams({ q: prompt })}`,
      external: true,
    },
    {
      title: "Open in Cursor",
      href: `https://cursor.com/link/prompt?${new URLSearchParams({ text: prompt })}`,
      external: true,
    },
  ];
  if (githubUrl) links.push({ title: "Open in GitHub", href: githubUrl, external: true });
  return links;
}
