import assert from "node:assert/strict";
import { test } from "node:test";
import { feedbackTitle, renderFeedbackComment, sanitizeFeedbackText } from "./feedback-render.js";

const base = {
  rating: "okay" as const,
  text: "hello",
  pageUrl: "https://coder.com/docs/v2.37/admin/users/",
  version: "2.37",
  follows: null,
};

test("a fence is one backtick longer than the longest run in the text", () => {
  const three = renderFeedbackComment({ ...base, text: "a ``` b" });
  assert.ok(three.includes("\n````\na ``` b\n````"));
  const five = renderFeedbackComment({ ...base, text: "x `````" });
  assert.ok(five.includes("\n``````\nx `````\n``````"));
});

test("the text is fenced verbatim and a plain text uses a three backtick fence", () => {
  assert.ok(renderFeedbackComment(base).includes("\n```\nhello\n```"));
});

test("mentions, issue references and tags are neutralised", () => {
  assert.equal(sanitizeFeedbackText("@jess #123 <b>").text, "＠jess ＃123 &lt;b>");
  assert.equal(sanitizeFeedbackText("#hashtag").text, "#hashtag");
});

const secrets: [string, string, string][] = [
  ["GitHub", `ghp_${"a".repeat(36)}`, "ghp_"],
  ["GitHub", `github_pat_${"A1".repeat(15)}`, "github_pat_"],
  ["GitLab", `glpat-${"x".repeat(20)}`, "glpat-"],
  ["AWS", `AKIA${"A".repeat(16)}`, "AKIA"],
  ["Slack", "xoxb-1-2", "xoxb-"],
  ["Slack", "xoxa-1-2", "xoxa-"],
  ["Slack", "xoxp-1-2", "xoxp-"],
  ["Slack", "xoxr-1-2", "xoxr-"],
  ["Slack", "xoxs-1-2", "xoxs-"],
  ["Slack", "xoxe-1-2", "xoxe-"],
  ["OpenAI", `sk-${"q".repeat(30)}`, "sk-"],
  ["JWT", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln", "eyJ"],
  [
    "private key",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----",
    "BEGIN",
  ],
  ["Coder session", "abcDEF1234-abcdefghijklmnopqrstuv", "abcDEF1234"],
];

for (const [kind, secret, marker] of secrets) {
  test(`a ${kind} token is redacted (${marker})`, () => {
    const result = sanitizeFeedbackText(`before ${secret} after`);
    assert.equal(result.text, `before [redacted: looks like a ${kind} token] after`);
    assert.deepEqual(result.redactions, [kind]);
    const body = renderFeedbackComment({ ...base, text: `my ${secret}` });
    assert.ok(body.startsWith("contains-secret"));
    assert.equal(body.includes(secret), false);
  });
}

test("text without secrets has no note and no redactions", () => {
  assert.deepEqual(sanitizeFeedbackText("plain words-here").redactions, []);
  assert.equal(renderFeedbackComment(base).startsWith("contains-secret"), false);
});

test("the comment names the rating, page and version", () => {
  const body = renderFeedbackComment({ ...base, rating: "love" });
  assert.ok(body.includes("Rating: Love it"));
  assert.ok(body.includes("Page: https://coder.com/docs/v2.37/admin/users/"));
  assert.ok(body.includes("Version: 2.37"));
});

test("a rating with no text has no fence", () => {
  assert.equal(renderFeedbackComment({ ...base, text: "" }).includes("```"), false);
});

test("follows names the earlier submission", () => {
  const body = renderFeedbackComment({ ...base, follows: "k3j9x2m1" });
  assert.ok(body.includes("Follows: submission k3j9x2m1"));
  assert.equal(renderFeedbackComment(base).includes("Follows"), false);
});

test("the title uses the canonical version segment", () => {
  assert.equal(feedbackTitle("2.37", "/admin/users/"), "Feedback: /v2.37/admin/users/");
  assert.equal(feedbackTitle("2.37.1", "/x/"), "Feedback: /@v2.37.1/x/");
  assert.equal(feedbackTitle("main", "/x/"), "Feedback: /@main/x/");
});

const contexts: [string, (secret: string) => string][] = [
  ["the middle of a sentence", (s) => `I pasted ${s} by mistake here`],
  ["the start of the text", (s) => `${s} was in my config`],
  ["the end of the text", (s) => `my config had ${s}`],
  ["the whole text", (s) => s],
  ["before a full stop", (s) => `it was ${s}.`],
  ["before a comma", (s) => `it was ${s}, sorry`],
  ["inside parentheses", (s) => `(see ${s})`],
  ["inside double quotes", (s) => `token="${s}"`],
  ["inside single quotes", (s) => `token='${s}'`],
  ["before a newline", (s) => `first\n${s}\nlast`],
  ["inside a code fence", (s) => `\`\`\`\nexport TOKEN=${s}\n\`\`\``],
  ["inside inline code", (s) => `run \`login ${s}\` now`],
  ["inside a link", (s) => `[docs](https://example.com/?t=${s})`],
];

for (const [kind, secret, marker] of secrets) {
  for (const [where, wrap] of contexts) {
    test(`a ${kind} token is redacted in ${where}`, () => {
      const result = sanitizeFeedbackText(wrap(secret));
      assert.equal(result.text.includes(secret), false, "the token survived");
      assert.equal(result.text.includes(marker) && marker !== "BEGIN", false, "a prefix survived");
      assert.deepEqual(result.redactions, [kind]);
    });
  }
}

test("a Coder session pattern only redacts a whole token", () => {
  const longer = "abcDEF1234-abcdefghijklmnopqrstuvwxyz";
  const hyphened = "abcDEF1234-abcdefghijklmnopqrstuv-extra";
  const prefixed = "xabcDEF1234-abcdefghijklmnopqrstuv";
  for (const text of [longer, hyphened, prefixed]) {
    assert.equal(sanitizeFeedbackText(text).text, text);
    assert.deepEqual(sanitizeFeedbackText(text).redactions, []);
  }
});

const neighbours: [string, (secret: string) => string][] = [
  ["an underscore before", (s) => `MY_${s}`],
  ["an underscore after", (s) => `${s}_prod`],
  ["underscores on both sides", (s) => `KEY_${s}_prod`],
];

for (const [kind, secret] of secrets) {
  for (const [where, wrap] of neighbours) {
    test(`a ${kind} token is redacted with ${where}`, () => {
      const result = sanitizeFeedbackText(wrap(secret));
      assert.equal(result.text.includes(secret), false, "the token survived");
      assert.deepEqual(result.redactions, [kind]);
    });
  }
}

const glued: [string, (secret: string) => string][] = [
  ["a letter before", (s) => `x${s}`],
  ["a digit before", (s) => `9${s}`],
  ["a letter after", (s) => `${s}x`],
  ["a digit after", (s) => `${s}9`],
];

// OpenAI keys start with a common word ending, so a letter or digit before is prose; Coder is whole-token only.
for (const [kind, secret] of secrets.filter(([k]) => k !== "OpenAI" && k !== "Coder session")) {
  for (const [where, wrap] of glued) {
    test(`a ${kind} token is redacted with ${where}`, () => {
      const result = sanitizeFeedbackText(wrap(secret));
      assert.equal(result.text.includes(secret), false, "the token survived");
      assert.deepEqual(result.redactions, [kind]);
    });
  }
}

test("an OpenAI key glued to a letter or digit after is redacted; prose containing sk- is not", () => {
  const key = `sk-${"q".repeat(30)}`;
  assert.deepEqual(sanitizeFeedbackText(`${key}x`).redactions, ["OpenAI"]);
  assert.deepEqual(sanitizeFeedbackText(`${key}9`).redactions, ["OpenAI"]);
  for (const prose of ["the risk-assessment-framework-document", "task-management-system-config"]) {
    assert.equal(sanitizeFeedbackText(prose).text, prose);
  }
});
