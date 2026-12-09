import { FEEDBACK_OPINION_LABELS } from "@coder/docs-manifest/safe-urls";
import { versionSegment } from "@coder/docs-manifest/version-segment";
import type { FeedbackRating } from "./feedback-payload";

const ID = "[A-Za-z0-9_-]";
// The PEM block goes first so its body is never scanned as another kind.
const SECRET_PATTERNS: readonly { kind: string; pattern: RegExp }[] = [
  {
    kind: "private key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  },
  { kind: "GitHub", pattern: /(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { kind: "GitLab", pattern: new RegExp(`glpat-${ID}{20,}`, "g") },
  { kind: "AWS", pattern: /AKIA[0-9A-Z]{16}/g },
  { kind: "Slack", pattern: /xox[abeprs]-[A-Za-z0-9-]+/g },
  { kind: "OpenAI", pattern: new RegExp(`(?<![A-Za-z0-9])sk-${ID}{20,}`, "g") },
  { kind: "JWT", pattern: new RegExp(`eyJ${ID}{5,}\\.${ID}{5,}(?:\\.${ID}*)?`, "g") },
  // Whole token only: ten, a hyphen, twenty-two.
  {
    kind: "Coder session",
    pattern: /(?<![A-Za-z0-9-])[A-Za-z0-9]{10}-[A-Za-z0-9]{22}(?![A-Za-z0-9-])/g,
  },
];

export function sanitizeFeedbackText(text: string): { text: string; redactions: string[] } {
  const redactions: string[] = [];
  let out = text;
  for (const { kind, pattern } of SECRET_PATTERNS) {
    out = out.replace(pattern, () => {
      if (!redactions.includes(kind)) redactions.push(kind);
      return `[redacted: looks like a ${kind} token]`;
    });
  }
  out = out
    .replace(/@/g, "＠")
    .replace(/#(?=\d)/g, "＃")
    .replace(/</g, "&lt;");
  return { text: out, redactions };
}

function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}

export function renderFeedbackComment(input: {
  rating: FeedbackRating;
  text: string;
  pageUrl: string;
  version: string;
  follows: string | null;
}): string {
  const { text, redactions } = sanitizeFeedbackText(input.text);
  const parts: string[] = [];
  if (redactions.length > 0) {
    parts.push(`contains-secret: redacted ${redactions.join(", ")}`);
  }
  const lines = [
    `Rating: ${FEEDBACK_OPINION_LABELS[input.rating]}`,
    `Page: ${input.pageUrl}`,
    `Version: ${input.version}`,
  ];
  if (input.follows !== null) lines.push(`Follows: submission ${input.follows}`);
  parts.push(lines.join("\n"));
  if (text.trim() !== "") {
    const fence = fenceFor(text);
    parts.push(`${fence}\n${text}\n${fence}`);
  }
  return parts.join("\n\n");
}

export function feedbackTitle(versionId: string, path: string): string {
  return `Feedback: /${versionSegment(versionId)}${path}`;
}
