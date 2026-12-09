import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import {
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_OPINIONS,
  FEEDBACK_OPINION_LABELS,
} from "@coder/docs-manifest/safe-urls";
import { FeedbackRow } from "./feedback-row.js";
import { resetVersionsDocumentCache } from "./versions-document-client.js";

const VERSIONS_URL = "/docs/versions.json";
const ENDPOINT = "/docs/api/feedback";

const enabled = { enabled: true, muted: [], message: null };

interface Posted {
  url: string;
  body: Record<string, unknown>;
}

interface Harness {
  fetchImpl: typeof fetch;
  posts: Posted[];
}

function harness(
  feedback: unknown,
  post: () => Response | Promise<Response> = () => new Response("{}", { status: 200 }),
): Harness {
  const posts: Posted[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return post();
    }
    const document = {
      schemaVersion: 1,
      lines: [],
      banner: null,
      ...(feedback === undefined ? {} : { feedback }),
    };
    return new Response(JSON.stringify(document), { status: 200 });
  };
  return { fetchImpl, posts };
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  resetVersionsDocumentCache();
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

async function render(
  h: Harness,
  props: { version?: string; path?: string; versionsUrl?: string } = {},
) {
  await act(async () => {
    root.render(
      <FeedbackRow
        versionsUrl={props.versionsUrl ?? VERSIONS_URL}
        endpoint={ENDPOINT}
        version={props.version ?? "2.37"}
        path={props.path ?? "/admin/users/"}
        fetchImpl={h.fetchImpl}
      />,
    );
  });
  await act(async () => {});
}

function faceButtons(): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button[data-opinion]"));
}

function face(name: string): HTMLButtonElement {
  const found = faceButtons().find((button) => button.getAttribute("aria-label") === name);
  assert.ok(found, `no face named ${name}`);
  return found;
}

async function click(button: Element) {
  await act(async () => {
    (button as HTMLElement).click();
  });
  await act(async () => {});
}

function buttonNamed(text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === text,
  );
  assert.ok(found, `no button labelled ${text}`);
  return found;
}

async function type(field: HTMLTextAreaElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )?.set;
    setter?.call(field, value);
    field.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

function textarea(): HTMLTextAreaElement {
  const found = container.querySelector("textarea");
  assert.ok(found, "no textarea");
  return found;
}

function deferred() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { gate, release };
}

test("renders nothing while the document is loading", async () => {
  const never: typeof fetch = () => new Promise(() => {});
  await act(async () => {
    root.render(
      <FeedbackRow
        versionsUrl={VERSIONS_URL}
        endpoint={ENDPOINT}
        version="2.37"
        path="/admin/users/"
        fetchImpl={never}
      />,
    );
  });
  assert.equal(container.innerHTML, "");
});

test("renders nothing on a failed fetch, a null feedback item, or a disabled one without a message", async () => {
  const failing: typeof fetch = async () => new Response("no", { status: 500 });
  await render({ fetchImpl: failing, posts: [] });
  assert.equal(container.innerHTML, "");
  resetVersionsDocumentCache();
  await render(harness(null));
  assert.equal(container.innerHTML, "");
  resetVersionsDocumentCache();
  await render(harness({ enabled: false, muted: [], message: null }));
  assert.equal(container.innerHTML, "");
});

test("a feedback item of the wrong shape counts as absent", async () => {
  await render(harness({ enabled: "yes", muted: [], message: null }));
  assert.equal(container.innerHTML, "");
});

test("a disabled item with a message shows only that message", async () => {
  await render(harness({ enabled: false, muted: [], message: "Feedback is paused for now." }));
  assert.equal(container.textContent, "Feedback is paused for now.");
  assert.equal(container.querySelectorAll("button").length, 0);
});

test("a muted page says feedback is closed and offers no faces", async () => {
  await render(harness({ enabled: true, muted: ["/v2.37/admin/users/"], message: null }));
  assert.equal(container.textContent, "Feedback is closed for this page");
  assert.equal(container.querySelectorAll("button").length, 0);
});

test("the muted key uses the canonical version segment and tolerates a missing trailing slash", async () => {
  const muted = ["/@v2.37.1/admin/users/", "/@main/"];
  await render(harness({ enabled: true, muted, message: null }), {
    version: "2.37.1",
    path: "/admin/users",
  });
  assert.equal(container.textContent, "Feedback is closed for this page");
  resetVersionsDocumentCache();
  await render(harness({ enabled: true, muted, message: null }), { version: "main", path: "/" });
  assert.equal(container.textContent, "Feedback is closed for this page");
  resetVersionsDocumentCache();
  await render(harness({ enabled: true, muted, message: null }), {
    version: "2.37",
    path: "/admin/users/",
  });
  assert.equal(faceButtons().length, 4);
});

test("an enabled item shows the question and four named faces in order", async () => {
  await render(harness(enabled));
  const section = container.querySelector("section#docs-feedback");
  assert.ok(section);
  const labelledBy = section.getAttribute("aria-labelledby");
  assert.ok(labelledBy);
  assert.equal(
    container.querySelector(`[id="${labelledBy}"]`)?.textContent,
    "Was this page helpful?",
  );
  assert.deepEqual(
    faceButtons().map((button) => button.getAttribute("aria-label")),
    ["Hate it", "Not great", "It's okay", "Love it"],
  );
  for (const button of faceButtons()) {
    assert.equal(button.getAttribute("title"), button.getAttribute("aria-label"));
    assert.equal(button.getAttribute("type"), "button");
  }
});

test("choosing a face posts one rating with an empty message and then shows the form", async () => {
  const h = harness(enabled);
  await render(h);
  assert.equal(container.querySelector("form"), null);
  await click(face("Love it"));
  assert.equal(h.posts.length, 1);
  const [sent] = h.posts;
  assert.equal(sent?.url, ENDPOINT);
  assert.equal(sent?.body.kind, "page");
  assert.equal(sent?.body.opinion, "love");
  assert.equal(sent?.body.message, "");
  assert.equal(sent?.body.follows, null);
  assert.equal(sent?.body.widget, 1);
  assert.equal(sent?.body.hp, "");
  assert.match(String(sent?.body.submission), /^[a-z0-9]{6,32}$/);
  assert.equal(
    JSON.stringify(sent?.body.page),
    JSON.stringify({ version: "2.37", path: "/admin/users/" }),
  );
  assert.ok(container.querySelector("form"));
  assert.equal(face("Love it").getAttribute("aria-pressed"), "true");
  assert.equal(face("Hate it").getAttribute("aria-pressed"), "false");
});

test("each face maps to its opinion value", async () => {
  const expected: Record<string, string> = {
    "Hate it": "hate",
    "Not great": "not-great",
    "It's okay": "okay",
    "Love it": "love",
  };
  for (const [name, opinion] of Object.entries(expected)) {
    resetVersionsDocumentCache();
    localStorage.clear();
    const h = harness(enabled);
    await render(h);
    await click(face(name));
    assert.equal(h.posts[0]?.body.opinion, opinion);
  }
});

test("the path is posted with a trailing slash even when the prop has none", async () => {
  const h = harness(enabled);
  await render(h, { path: "/admin/users" });
  await click(face("It's okay"));
  assert.equal(
    JSON.stringify(h.posts[0]?.body.page),
    JSON.stringify({ version: "2.37", path: "/admin/users/" }),
  );
});

test("Send posts the typed message as a second request that follows the rating", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Not great"));
  await type(textarea(), "The table is wrong.");
  await click(buttonNamed("Send"));
  assert.equal(h.posts.length, 2);
  const [first, second] = h.posts;
  assert.equal(second?.body.message, "The table is wrong.");
  assert.equal(second?.body.opinion, "not-great");
  assert.equal(second?.body.follows, first?.body.submission);
  assert.notEqual(second?.body.submission, first?.body.submission);
  assert.equal(
    container.textContent?.includes("Thanks. Your feedback went to the Coder docs team."),
    true,
  );
  assert.equal(container.querySelector("form"), null);
});

test("Send more reopens an empty form", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Not great"));
  await type(textarea(), "First.");
  await click(buttonNamed("Send"));
  await click(buttonNamed("Send more"));
  assert.equal(textarea().value, "");
});

test("Skip posts nothing and collapses the form", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Love it"));
  await click(buttonNamed("Skip"));
  assert.equal(h.posts.length, 1);
  assert.equal(container.querySelector("form"), null);
  assert.equal(face("Love it").getAttribute("aria-pressed"), "true");
});

test("the textarea is limited to 2000 characters and carries the privacy line", async () => {
  await render(harness(enabled));
  await click(face("Love it"));
  assert.equal(textarea().getAttribute("maxlength"), "2000");
  assert.equal(
    container.textContent?.includes("Please don't include personal or account information."),
    true,
  );
  assert.equal(
    textarea().getAttribute("placeholder"),
    "Tell us what was missing, wrong, or confusing.",
  );
  const labelId = textarea().getAttribute("aria-labelledby");
  assert.ok(labelId);
  assert.equal(
    container.querySelector(`[id="${labelId}"]`)?.textContent?.startsWith("What could be better?"),
    true,
  );
});

test("a network failure shows the error and keeps the text", async () => {
  let mode: "ok" | "down" = "ok";
  const h = harness(enabled, () => {
    if (mode === "down") throw new TypeError("network");
    return new Response("{}", { status: 200 });
  });
  await render(h);
  await click(face("Love it"));
  mode = "down";
  await type(textarea(), "Keep me.");
  await click(buttonNamed("Send"));
  assert.equal(container.textContent?.includes("Couldn't send feedback"), true);
  assert.equal(textarea().value, "Keep me.");
});

for (const status of [429, 503]) {
  test(`a ${status} shows the busy message and keeps the text`, async () => {
    let mode: "ok" | "busy" = "ok";
    const h = harness(enabled, () =>
      mode === "ok" ? new Response("{}", { status: 200 }) : new Response("{}", { status }),
    );
    await render(h);
    await click(face("Love it"));
    mode = "busy";
    await type(textarea(), "Still here.");
    await click(buttonNamed("Send"));
    assert.equal(container.textContent?.includes("Feedback is busy, try again later."), true);
    assert.equal(textarea().value, "Still here.");
  });
}

test("the honeypot is hidden from assistive tech and tab order, sent empty, and each request carries elapsedMs", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Love it"));
  const hp = container.querySelector<HTMLInputElement>('input[name="hp"]');
  assert.ok(hp);
  assert.equal(hp.getAttribute("aria-hidden"), "true");
  assert.equal(hp.getAttribute("tabindex"), "-1");
  assert.equal(hp.value, "");
  await type(textarea(), "Hello there.");
  await click(buttonNamed("Send"));
  assert.equal(h.posts.length, 2);
  for (const posted of h.posts) {
    assert.equal(posted.body.hp, "");
    assert.equal(typeof posted.body.elapsedMs, "number");
    assert.equal(Number.isInteger(posted.body.elapsedMs), true);
    assert.equal(Number(posted.body.elapsedMs) >= 0, true);
  }
});

test("a reload shows the chosen face from storage without posting", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("It's okay"));
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  resetVersionsDocumentCache();
  const again = harness(enabled);
  await render(again);
  assert.equal(face("It's okay").getAttribute("aria-pressed"), "true");
  assert.equal(face("Love it").getAttribute("aria-pressed"), "false");
  assert.equal(again.posts.length, 0);
});

test("the stored face is per version and page", async () => {
  await render(harness(enabled));
  await click(face("It's okay"));
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  resetVersionsDocumentCache();
  await render(harness(enabled), { path: "/other/" });
  assert.equal(face("It's okay").getAttribute("aria-pressed"), "false");
});

test("a throwing localStorage just shows the question", async () => {
  const proto = window.Storage.prototype;
  const { getItem, setItem } = proto;
  proto.getItem = () => {
    throw new Error("blocked");
  };
  proto.setItem = () => {
    throw new Error("blocked");
  };
  try {
    const h = harness(enabled);
    await render(h);
    assert.equal(faceButtons().length, 4);
    for (const button of faceButtons()) assert.equal(button.getAttribute("aria-pressed"), "false");
    await click(face("Love it"));
    assert.equal(h.posts.length, 1);
    assert.equal(face("Love it").getAttribute("aria-pressed"), "true");
  } finally {
    proto.getItem = getItem;
    proto.setItem = setItem;
  }
});

test("the markup has no style attribute and no email field", async () => {
  await render(harness(enabled));
  await click(face("Love it"));
  assert.equal(container.querySelectorAll("[style]").length, 0);
  assert.equal(container.querySelectorAll('input[type="email"], [name*="email" i]').length, 0);
});

test("a muted entry without a trailing slash still mutes the page, as the server reads it", async () => {
  await render(harness({ enabled: true, muted: ["/v2.37/admin/users"], message: null }));
  assert.equal(container.textContent, "Feedback is closed for this page");
});

test("a muted root entry mutes the root page", async () => {
  await render(harness({ enabled: true, muted: ["/@main"], message: null }), {
    version: "main",
    path: "/",
  });
  assert.equal(container.textContent, "Feedback is closed for this page");
});

test("a disabled item keeps its own message on a muted page", async () => {
  await render(harness({ enabled: false, muted: ["/v2.37/admin/users/"], message: "Paused." }));
  assert.equal(container.textContent, "Paused.");
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  resetVersionsDocumentCache();
  await render(harness({ enabled: false, muted: ["/v2.37/admin/users/"], message: null }));
  assert.equal(container.innerHTML, "");
});

test("requests omit credentials", async () => {
  const inits: (RequestInit | undefined)[] = [];
  const h = harness(enabled);
  const inner = h.fetchImpl;
  const spy: typeof fetch = async (input, init) => {
    if (init?.method === "POST") inits.push(init);
    return inner(input, init);
  };
  await render({ ...h, fetchImpl: spy });
  await click(face("Love it"));
  assert.equal(inits[0]?.credentials, "omit");
});

test("the textarea grows to fit its text", async () => {
  await render(harness(enabled));
  await click(face("Love it"));
  assert.equal(textarea().classList.contains("field-sizing-content"), true);
  assert.equal(textarea().getAttribute("maxlength"), "2000");
});

test("a second text follows the rating, not the first text", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Not great"));
  await type(textarea(), "First.");
  await click(buttonNamed("Send"));
  await click(buttonNamed("Send more"));
  await type(textarea(), "Second.");
  await click(buttonNamed("Send"));
  assert.equal(h.posts.length, 3);
  assert.equal(h.posts[1]?.body.follows, h.posts[0]?.body.submission);
  assert.equal(h.posts[2]?.body.follows, h.posts[0]?.body.submission);
});

test("focus moves to a real element after Skip and after Send", async () => {
  await render(harness(enabled));
  await click(face("Love it"));
  await click(buttonNamed("Skip"));
  assert.equal(document.activeElement === document.body, false);
  assert.equal(container.contains(document.activeElement), true);
  await click(face("Love it"));
  await type(textarea(), "Words.");
  await click(buttonNamed("Send"));
  assert.equal(document.activeElement === document.body, false);
  assert.equal(container.contains(document.activeElement), true);
  await click(buttonNamed("Send more"));
  await click(buttonNamed("Skip"));
  assert.equal(container.contains(document.activeElement), true);
});

test("the thanks and the errors appear inside a status live region", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Love it"));
  await type(textarea(), "Words.");
  await click(buttonNamed("Send"));
  const live = container.querySelector("output");
  assert.ok(live);
  assert.equal(
    live.textContent?.includes("Thanks. Your feedback went to the Coder docs team."),
    true,
  );
  resetVersionsDocumentCache();
  localStorage.clear();
  let down = false;
  const failing = harness(enabled, () => {
    if (down) throw new TypeError("network");
    return new Response("{}", { status: 200 });
  });
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await render(failing);
  await click(face("Love it"));
  down = true;
  await type(textarea(), "Words.");
  await click(buttonNamed("Send"));
  assert.equal(
    container.querySelector("output")?.textContent?.includes("Couldn't send feedback"),
    true,
  );
});

test("re-clicking the pressed face posts nothing and keeps the typed text", async () => {
  const h = harness(enabled);
  await render(h);
  await click(face("Love it"));
  await type(textarea(), "Keep.");
  await click(face("Love it"));
  assert.equal(h.posts.length, 1);
  assert.equal(textarea().value, "Keep.");
});

test("a second face click while a request is in flight is ignored", async () => {
  const slow = deferred();
  const h = harness(enabled, async () => {
    await slow.gate;
    return new Response("{}", { status: 200 });
  });
  await render(h);
  await act(async () => {
    face("Love it").click();
    face("Hate it").click();
  });
  assert.equal(h.posts.length, 1);
  slow.release();
  await act(async () => {});
  assert.equal(face("Love it").getAttribute("aria-pressed"), "true");
});

test("a face click and a second Send are ignored while a text Send is in flight", async () => {
  const slow = deferred();
  let n = 0;
  const h = harness(enabled, async () => {
    n += 1;
    if (n === 2) await slow.gate;
    return new Response("{}", { status: 200 });
  });
  await render(h);
  await click(face("Love it"));
  await type(textarea(), "Words.");
  await act(async () => {
    buttonNamed("Send").click();
  });
  assert.equal(buttonNamed("Send").disabled, true);
  await act(async () => {
    face("Hate it").click();
  });
  assert.equal(h.posts.length, 2);
  assert.equal(face("Love it").getAttribute("aria-pressed"), "true");
  slow.release();
  await act(async () => {});
});

test("the pressed face keeps the same border width as the others", async () => {
  await render(harness(enabled));
  await click(face("Love it"));
  for (const button of faceButtons()) {
    assert.equal(button.className.includes("aria-pressed:border-2"), false);
    assert.equal(button.classList.contains("border-2"), true);
  }
});

test("a failed rating is not remembered", async () => {
  const h = harness(enabled, () => new Response("{}", { status: 500 }));
  await render(h);
  await click(face("Love it"));
  assert.equal(
    Object.keys(localStorage).some((key) => key.startsWith("coder-docs-feedback:")),
    false,
  );
});

test("an error clears when the form collapses", async () => {
  const h = harness(enabled, () => new Response("{}", { status: 500 }));
  await render(h);
  await click(face("Love it"));
  assert.equal(container.textContent?.includes("Couldn't send feedback"), true);
  await click(buttonNamed("Skip"));
  assert.equal(container.textContent?.includes("Couldn't send feedback"), false);
});

test("a build whose id is not a line, tag or main renders no row instead of throwing", async () => {
  await render(harness(enabled), { version: "pr-123/preview" });
  assert.equal(container.querySelector("#docs-feedback"), null);
  assert.equal(container.textContent, "");
});

test("the message field takes the shared maximum length", async () => {
  await render(harness(enabled));
  await click(face("Not great"));
  const field = container.querySelector("textarea");
  assert.equal(field?.getAttribute("maxlength"), String(FEEDBACK_MESSAGE_MAX));
});

test("the faces are the shared opinions, in order, with the shared labels", async () => {
  await render(harness(enabled));
  assert.deepEqual(
    faceButtons().map((button) => button.getAttribute("data-opinion")),
    [...FEEDBACK_OPINIONS],
  );
  assert.deepEqual(
    faceButtons().map((button) => button.getAttribute("aria-label")),
    FEEDBACK_OPINIONS.map((opinion) => FEEDBACK_OPINION_LABELS[opinion]),
  );
});
