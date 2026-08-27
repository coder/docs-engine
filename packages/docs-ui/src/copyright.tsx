type Props = {
  /**
   * The year shown in the notice. Injected by the host rather than read here: a
   * live site passes the build-time year (so each deploy stays current), while a
   * frozen offline export pins the year of its build. Keeping the year out of
   * this component keeps it pure and framework-agnostic, so it renders the same
   * in Next and in the in-product SPA.
   */
  year: number;
  /** Rights holder. Defaults to the name Coder's general counsel specified. */
  owner?: string;
  className?: string;
};

/**
 * The legal copyright notice for the docs UI footer, requested by Coder's
 * general counsel: `(c) {year} {owner}. All Rights Reserved.`
 *
 * A trailing period in `owner` (for example "Coder Technologies, Inc.") is not
 * duplicated, since the notice supplies its own sentence period.
 */
export function Copyright({ year, owner = "Coder Technologies", className }: Props) {
  const holder = owner.replace(/\.\s*$/, "");
  return <p className={className}>{`© ${year} ${holder}. All Rights Reserved.`}</p>;
}
