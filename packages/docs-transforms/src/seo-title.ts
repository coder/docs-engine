/** The longest `seo_title` a page may carry. */
export const MAX_SEO_TITLE_CHARS = 120;

/** Whether `value` is a usable `seo_title`: one non-blank line of at most `MAX_SEO_TITLE_CHARS` characters. */
export function isSeoTitle(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.length <= MAX_SEO_TITLE_CHARS &&
    !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value)
  );
}
