"use client";

import {
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_OPINIONS,
  FEEDBACK_OPINION_LABELS,
  type FeedbackOpinion,
  canonicalFeedbackPath,
} from "@coder/docs-manifest/safe-urls";
import { isVersionId, versionSegment } from "@coder/docs-manifest/version-segment";
import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactElement } from "react";
import { useVersionsDocument } from "./versions-document-client.js";

type Opinion = FeedbackOpinion;

const EMOJI: Record<Opinion, string> = { hate: "😞", "not-great": "🙁", okay: "🙂", love: "😍" };

const FACES: readonly { opinion: Opinion; label: string; emoji: string }[] = FEEDBACK_OPINIONS.map(
  (opinion) => ({ opinion, label: FEEDBACK_OPINION_LABELS[opinion], emoji: EMOJI[opinion] }),
);

const STORAGE_PREFIX = "coder-docs-feedback:";

type Outcome = "ok" | "busy" | "error";
type Panel = "closed" | "form" | "sent";

function submissionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function elapsedSince(start: number | null): number {
  const now = Date.now();
  return Math.max(0, Math.round(now - (start ?? now)));
}

function readStoredOpinion(key: string): Opinion | null {
  try {
    const stored = window.localStorage.getItem(key);
    return FACES.find((face) => face.opinion === stored)?.opinion ?? null;
  } catch {
    return null;
  }
}

function writeStoredOpinion(key: string, opinion: Opinion): void {
  try {
    window.localStorage.setItem(key, opinion);
  } catch {
    // Storage blocked or full: the row simply asks again next load.
  }
}

const FOCUS =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring";

const BUTTON =
  "inline-flex min-h-8 min-w-8 items-center justify-center rounded-md border-2 border-fd-border px-3 text-sm font-medium text-fd-foreground hover:bg-fd-accent contrast-more:border-fd-foreground pointer-coarse:min-h-11 pointer-coarse:min-w-11";

function FeedbackWidget({
  endpoint,
  version,
  path,
  storageKey,
  labelId,
  fetchImpl,
}: {
  endpoint: string;
  version: string;
  path: string;
  storageKey: string;
  labelId: string;
  fetchImpl?: typeof fetch;
}): ReactElement {
  const [opinion, setOpinion] = useState<Opinion | null>(() => readStoredOpinion(storageKey));
  const [panel, setPanel] = useState<Panel>("closed");
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Outcome | null>(null);
  const [sending, setSending] = useState(false);
  const mountedAt = useRef<number | null>(null);
  useEffect(() => {
    mountedAt.current = Date.now();
  }, []);
  const hpRef = useRef<HTMLInputElement>(null);
  const ratingId = useRef<string | null>(null);
  const inFlight = useRef(false);
  const faceRefs = useRef(new Map<Opinion, HTMLButtonElement>());
  const statusRef = useRef<HTMLOutputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const previousPanel = useRef<Panel>("closed");
  const formLabelId = useId();
  const formHintId = useId();

  useEffect(() => {
    const before = previousPanel.current;
    previousPanel.current = panel;
    if (before === panel) return;
    if (panel === "sent") statusRef.current?.focus();
    else if (panel === "closed" && opinion !== null) faceRefs.current.get(opinion)?.focus();
    else if (panel === "form" && before === "sent") textRef.current?.focus();
  }, [panel, opinion]);

  async function post(
    chosen: Opinion,
    message: string,
    follows: string | null,
  ): Promise<{ outcome: Outcome; submission: string }> {
    const submission = submissionId();
    const send = fetchImpl ?? globalThis.fetch;
    try {
      const response = await send(endpoint, {
        method: "POST",
        credentials: "omit",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "page",
          opinion: chosen,
          message,
          page: { version, path },
          submission,
          follows,
          hp: hpRef.current?.value ?? "",
          elapsedMs: elapsedSince(mountedAt.current),
          widget: 1,
        }),
      });
      if (response.status === 429 || response.status === 503)
        return { outcome: "busy", submission };
      if (!response.ok) return { outcome: "error", submission };
      return { outcome: "ok", submission };
    } catch {
      return { outcome: "error", submission };
    }
  }

  async function choose(chosen: Opinion) {
    if (inFlight.current) return;
    if (chosen === opinion) {
      if (panel !== "form") setPanel("form");
      return;
    }
    inFlight.current = true;
    setSending(true);
    setOpinion(chosen);
    setPanel("form");
    setText("");
    setProblem(null);
    ratingId.current = null;
    const { outcome, submission } = await post(chosen, "", null);
    if (outcome === "ok") {
      ratingId.current = submission;
      writeStoredOpinion(storageKey, chosen);
    } else {
      setProblem(outcome);
    }
    inFlight.current = false;
    setSending(false);
  }

  function collapse() {
    setProblem(null);
    setPanel("closed");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (opinion === null || inFlight.current) return;
    if (text.trim() === "") {
      collapse();
      return;
    }
    inFlight.current = true;
    setSending(true);
    const { outcome } = await post(opinion, text, ratingId.current);
    inFlight.current = false;
    setSending(false);
    if (outcome === "ok") {
      setProblem(null);
      setPanel("sent");
    } else {
      setProblem(outcome);
      textRef.current?.focus();
    }
  }

  const chosen = FACES.find((face) => face.opinion === opinion);
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <h2 id={labelId} className="text-sm font-medium text-fd-foreground">
          Was this page helpful?
        </h2>
        <div className="flex gap-2">
          {FACES.map((face) => (
            <button
              key={face.opinion}
              type="button"
              data-opinion={face.opinion}
              aria-label={face.label}
              title={face.label}
              aria-pressed={face.opinion === opinion}
              ref={(node) => {
                if (node) faceRefs.current.set(face.opinion, node);
                else faceRefs.current.delete(face.opinion);
              }}
              aria-disabled={sending}
              onClick={() => void choose(face.opinion)}
              className={`${BUTTON} text-lg aria-pressed:border-fd-foreground aria-pressed:bg-fd-accent aria-disabled:opacity-60 ${FOCUS}`}
            >
              <span aria-hidden="true">{face.emoji}</span>
            </button>
          ))}
        </div>
        {chosen && panel !== "form" ? (
          <p className="text-sm text-fd-muted-foreground">Your answer: {chosen.label}</p>
        ) : null}
      </div>
      {panel === "form" ? (
        <form onSubmit={(event) => void submit(event)} className="mt-4 flex flex-col gap-2">
          <label id={formLabelId} htmlFor={`${formLabelId}-text`} className="text-sm font-medium">
            What could be better? <span className="font-normal">(optional)</span>
          </label>
          <textarea
            id={`${formLabelId}-text`}
            ref={textRef}
            aria-labelledby={formLabelId}
            aria-describedby={formHintId}
            value={text}
            maxLength={FEEDBACK_MESSAGE_MAX}
            placeholder="Tell us what was missing, wrong, or confusing."
            onChange={(event) => setText(event.target.value)}
            className={`field-sizing-content min-h-24 max-h-80 w-full overflow-y-auto rounded-md border border-fd-border bg-fd-background p-2 text-sm text-fd-foreground contrast-more:border-fd-foreground ${FOCUS}`}
          />
          <p id={formHintId} className="text-sm text-fd-muted-foreground">
            Please don't include personal or account information.
          </p>
          <input
            type="text"
            name="hp"
            defaultValue=""
            tabIndex={-1}
            aria-hidden="true"
            autoComplete="off"
            ref={hpRef}
            className="sr-only"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={sending}
              className={`${BUTTON} flex-1 sm:flex-none disabled:opacity-60 ${FOCUS}`}
            >
              Send
            </button>
            <button
              type="button"
              onClick={collapse}
              className={`${BUTTON} flex-1 sm:flex-none ${FOCUS}`}
            >
              Skip
            </button>
          </div>
        </form>
      ) : null}
      <output ref={statusRef} tabIndex={-1} className="mt-2 block text-sm text-fd-foreground">
        {panel === "sent"
          ? "Thanks. Your feedback went to the Coder docs team."
          : problem === "busy"
            ? "Feedback is busy, try again later."
            : problem === "error"
              ? "Couldn't send feedback"
              : null}
      </output>
      {panel === "sent" ? (
        <button
          type="button"
          onClick={() => {
            setText("");
            setPanel("form");
          }}
          className={`mt-1 inline-flex min-h-6 items-center text-sm font-medium underline underline-offset-4 pointer-coarse:min-h-11 ${FOCUS}`}
        >
          Send more
        </button>
      ) : null}
    </>
  );
}

/**
 * The reader feedback row, fed from /versions.json; `version` is the manifest id, `path` has a leading slash.
 */
export function FeedbackRow({
  versionsUrl,
  endpoint,
  version,
  path,
  fetchImpl,
}: {
  versionsUrl: string;
  endpoint: string;
  version: string;
  path: string;
  /** Test seam; production uses the global fetch. */
  fetchImpl?: typeof fetch;
}): ReactElement | null {
  const state = useVersionsDocument(versionsUrl, { fetchImpl });
  const labelId = useId();
  const feedback = state.status === "ready" ? state.document.feedback : null;
  if (feedback === null || !isVersionId(version)) return null;
  const page = canonicalFeedbackPath(path);
  const key = `/${versionSegment(version)}${page}`;
  const muted =
    feedback.enabled && feedback.muted.some((entry) => canonicalFeedbackPath(entry) === key);
  const message = muted
    ? "Feedback is closed for this page"
    : feedback.enabled
      ? null
      : feedback.message;
  if (message === "" || (message === null && !feedback.enabled)) return null;
  return (
    <section
      id="docs-feedback"
      aria-labelledby={labelId}
      tabIndex={-1}
      className="mt-8 border-t border-fd-border pt-6 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fd-ring"
    >
      {message !== null ? (
        <p id={labelId} className="text-sm text-fd-muted-foreground">
          {message}
        </p>
      ) : (
        <FeedbackWidget
          key={`${version}${page}`}
          endpoint={endpoint}
          version={version}
          path={page}
          storageKey={`${STORAGE_PREFIX}${version}:${page}`}
          labelId={labelId}
          fetchImpl={fetchImpl}
        />
      )}
    </section>
  );
}
