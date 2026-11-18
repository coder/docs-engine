/** The suffix of a page's Markdown twin: `/admin/users` has `/admin/users.md`. */
export const TWIN = ".md";

/** The page path a twin path names (`/admin/users.md` to `/admin/users`); null for any other path. */
export function pageOfTwin(path: string): string | null {
  if (!path.endsWith(TWIN)) return null;
  const page = path.slice(0, -TWIN.length);
  return page === "" || page.endsWith("/") ? null : page;
}

/** A page path's twin; a version's root page has `/index.md`. */
export function twinOf(page: string): string {
  const trimmed = page.replace(/\/+$/, "");
  return trimmed === "" ? `/index${TWIN}` : `${trimmed}${TWIN}`;
}
