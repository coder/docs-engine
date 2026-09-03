import { z } from "zod";

/**
 * One experiment as coder/coder describes it in `docs/experiments.json`, which
 * `scripts/experimentsdocgen` there generates from `codersdk.ExperimentsKnown`.
 * `safe` reports whether `--experiments=*` enables the flag.
 */
export const experimentSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  description: z.string(),
  safe: z.boolean(),
});

export type Experiment = z.infer<typeof experimentSchema>;

/** The document shape; `schemaVersion` is pinned so a future shape fails loudly. */
export const experimentsSchema = z.object({
  schemaVersion: z.literal(1),
  experiments: z.array(experimentSchema),
});

/**
 * Parse `docs/experiments.json`. Order is preserved (the generator sorts by
 * id). Malformed input throws with the path of the first problem so a sync
 * can report the file and field rather than a generic failure.
 */
export function parseExperiments(input: unknown): Experiment[] {
  const result = experimentsSchema.safeParse(input);
  if (!result.success) {
    const issue = result.error.issues[0];
    const at = issue && issue.path.length > 0 ? issue.path.join(".") : "document";
    throw new Error(
      `@coder/docs-config: invalid experiments.json: ${at}: ${issue?.message ?? "unknown error"}`,
    );
  }
  return result.data.experiments;
}

/**
 * The display name for a flag, or the flag id itself when the list does not
 * know it (a version without `experiments.json`, or a flag the deployment
 * enables that the docs' list predates).
 */
export function experimentDisplayName(experiments: readonly Experiment[], id: string): string {
  return experiments.find((experiment) => experiment.id === id)?.displayName ?? id;
}
