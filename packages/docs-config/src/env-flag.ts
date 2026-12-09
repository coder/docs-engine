/** An on/off build flag: `1` or `true` (any case, trimmed) is on; anything else, or unset, is off. */
export function envFlagOn(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}
