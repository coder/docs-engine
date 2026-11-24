/** A parsed JSON object. */
export type JsonObject = Record<string, unknown>;

/** Whether `value` is a plain object: not `null`, not an array. */
export const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
