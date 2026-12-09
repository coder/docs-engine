import {
  DEV_ID,
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_OPINIONS,
  type FeedbackOpinion,
  LINE_ID_PATTERN,
  TAG_ID_PATTERN,
  isSafeFeedbackPath,
} from "@coder/docs-manifest";
import { z } from "zod";

export type FeedbackRating = FeedbackOpinion;

export interface FeedbackPayload {
  kind: "page";
  opinion: FeedbackRating;
  message: string;
  page: { version: string; path: string };
  submission: string;
  follows: string | null;
  hp: string;
  elapsedMs: number;
  widget: 1;
}

export class FeedbackPayloadError extends Error {
  constructor(readonly reason: string) {
    super(`invalid feedback payload: ${reason}`);
    this.name = "FeedbackPayloadError";
  }
}

const URLS_MAX = 3;
const MIN_TEXT_RATIO = 0.4;
const SUBMISSION_ID = /^[a-z0-9]{6,32}$/;
// Slugs are letters, digits, `_` and `-`, plus dots in classic slugs.
export const FEEDBACK_PATH_ALPHABET = /^[A-Za-z0-9_./-]+$/;
const URL_PATTERN = /https?:\/\/\S+/gi;

const cleanMessage = (raw: string) =>
  raw
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\p{Cc}\p{Cf}]/gu, (char) => (char === "\n" || char === "\t" ? char : ""));

function messageProblem(message: string): string | null {
  if (Array.from(message).length > FEEDBACK_MESSAGE_MAX) return "message too long";
  const urls = message.match(URL_PATTERN) ?? [];
  if (urls.length > URLS_MAX) return "too many links";
  const compact = Array.from(message.replace(/\s/gu, ""));
  if (compact.length === 0) return null;
  if (message.replace(URL_PATTERN, "").trim() === "") return "message is only a link";
  const textual = compact.filter((char) => /[\p{L}\p{N}]/u.test(char)).length;
  return textual / compact.length < MIN_TEXT_RATIO ? "message is mostly symbols" : null;
}

const submissionId = z.string().regex(SUBMISSION_ID);

const schema = z.strictObject({
  kind: z.literal("page"),
  opinion: z.enum(FEEDBACK_OPINIONS),
  message: z
    .string()
    .transform(cleanMessage)
    .superRefine((message, ctx) => {
      const problem = messageProblem(message);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
  page: z.strictObject({
    version: z
      .string()
      .refine(
        (v) => v === DEV_ID || LINE_ID_PATTERN.test(v) || TAG_ID_PATTERN.test(v),
        "bad version",
      ),
    path: z
      .string()
      .refine(
        (path) => FEEDBACK_PATH_ALPHABET.test(path) && isSafeFeedbackPath(path),
        "unsafe path",
      ),
  }),
  submission: submissionId,
  follows: submissionId.nullable(),
  hp: z.string().max(256),
  elapsedMs: z.number().int().nonnegative(),
  widget: z.literal(1),
});

export function parseFeedbackPayload(body: unknown): FeedbackPayload {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  if (issue?.code === "unrecognized_keys") {
    throw new FeedbackPayloadError(`unknown field: ${issue.keys.join(", ")}`);
  }
  const where = issue?.path.join(".") || "body";
  throw new FeedbackPayloadError(`${where}: ${issue?.message ?? "invalid"}`);
}
