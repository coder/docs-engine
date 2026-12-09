import assert from "node:assert/strict";
import { test } from "node:test";
import { createLinearSink, FeedbackSinkError } from "./feedback-linear.js";

type Handler = (url: string, init: RequestInit, n: number) => Response;
type Recorded = { url: string; init: RequestInit };

const SECRET = "lin_secret_value_123";
const entry = { title: "Feedback: 2.37 /admin/users/", body: "the body" };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function token(value: string): Response {
  return json({ access_token: value, token_type: "Bearer", expires_in: 2592000 });
}

function setup(handler: Handler) {
  const calls: Recorded[] = [];
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return handler(url, init, calls.length);
  };
  const sink = createLinearSink({
    clientId: "client-id",
    clientSecret: SECRET,
    teamId: "team-1",
    fetchImpl,
  });
  return { calls, sink };
}

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`no item at ${index}`);
  return item;
}

function bodyText(call: Recorded): string {
  return String(call.init.body);
}

function gql(call: Recorded): { query: string; variables: Record<string, unknown> } {
  return JSON.parse(bodyText(call));
}

function header(call: Recorded, name: string): string | null {
  return new Headers(call.init.headers).get(name);
}

function isToken(call: Recorded): boolean {
  return call.url === "https://api.linear.app/oauth/token";
}

const existing = (id = "issue-9") => json({ data: { issues: { nodes: [{ id }] } } });
const none = () => json({ data: { issues: { nodes: [] } } });
const commented = () =>
  json({ data: { commentCreate: { success: true, comment: { id: "comment-1" } } } });
const created = () =>
  json({ data: { issueCreate: { success: true, issue: { id: "issue-new" } } } });

function route(overrides: { lookup?: () => Response } = {}): Handler {
  return (url, init) => {
    if (url === "https://api.linear.app/oauth/token") return token("tok-1");
    const { query } = JSON.parse(String(init.body)) as { query: string };
    if (query.includes("issueCreate")) return created();
    if (query.includes("commentCreate")) return commented();
    return (overrides.lookup ?? none)();
  };
}

test("the first submit requests a client_credentials token with the three scopes", async () => {
  const { calls, sink } = setup(route({ lookup: existing }));
  await sink.submit(entry);
  assert.equal(at(calls, 0).url, "https://api.linear.app/oauth/token");
  assert.equal(at(calls, 0).init.method, "POST");
  assert.equal(header(at(calls, 0), "content-type"), "application/x-www-form-urlencoded");
  const form = new URLSearchParams(bodyText(at(calls, 0)));
  assert.equal(form.get("grant_type"), "client_credentials");
  assert.equal(form.get("scope"), "read,issues:create,comments:create");
  assert.equal(form.get("client_id"), "client-id");
  assert.equal(form.get("client_secret"), SECRET);
});

test("the token is reused on the next submit", async () => {
  const { calls, sink } = setup(route({ lookup: existing }));
  await sink.submit(entry);
  await sink.submit(entry);
  assert.equal(calls.filter(isToken).length, 1);
});

test("API calls send the token as a bearer header to the GraphQL endpoint", async () => {
  const { calls, sink } = setup(route({ lookup: existing }));
  await sink.submit(entry);
  assert.equal(at(calls, 1).url, "https://api.linear.app/graphql");
  assert.equal(header(at(calls, 1), "authorization"), "Bearer tok-1");
});

test("every request carries an abort signal", async () => {
  const { calls, sink } = setup(route({ lookup: existing }));
  await sink.submit(entry);
  for (const call of calls) assert.ok(call.init.signal instanceof AbortSignal);
});

test("an open issue with the title gets a comment and no issueCreate", async () => {
  const { calls, sink } = setup(route({ lookup: existing }));
  const result = await sink.submit(entry);
  assert.equal(result.commentId, "comment-1");
  const queries = calls.filter((c) => !isToken(c)).map((c) => gql(c).query);
  assert.equal(queries.filter((q) => q.includes("issueCreate")).length, 0);
  const comment = calls
    .map((c) => (isToken(c) ? null : gql(c)))
    .find((g) => g?.query.includes("commentCreate"));
  assert.equal(comment?.variables.issueId, "issue-9");
  assert.equal(comment?.variables.body, "the body");
});

test("with no open issue the sink creates one with the team and title, then comments", async () => {
  const { calls, sink } = setup(route());
  const result = await sink.submit(entry);
  assert.equal(result.commentId, "comment-1");
  const api = calls.filter((c) => !isToken(c)).map(gql);
  assert.equal(api.length, 3);
  assert.ok(at(api, 1).query.includes("issueCreate"));
  assert.equal(at(api, 1).variables.teamId, "team-1");
  assert.equal(at(api, 1).variables.title, entry.title);
  assert.ok(at(api, 2).query.includes("commentCreate"));
  assert.equal(at(api, 2).variables.issueId, "issue-new");
});

test("the lookup filters by team id, exact title and open states, never a search", async () => {
  const { calls, sink } = setup(route());
  await sink.submit(entry);
  const lookup = gql(at(calls, 1));
  assert.ok(lookup.query.includes("team: { id: { eq: $teamId } }"));
  assert.ok(lookup.query.includes("title: { eq: $title }"));
  assert.ok(lookup.query.includes('state: { type: { nin: ["completed", "canceled"] } }'));
  assert.equal(lookup.query.includes("searchIssues"), false);
  assert.equal(lookup.query.includes("containsIgnoreCase"), false);
  assert.equal(lookup.variables.teamId, "team-1");
  assert.equal(lookup.variables.title, entry.title);
});

test("a 401 from the API mints a new token once and retries once", async () => {
  let lookups = 0;
  let tokens = 0;
  const { calls, sink } = setup((url, init) => {
    if (url === "https://api.linear.app/oauth/token") return token(`tok-${++tokens}`);
    const { query } = JSON.parse(String(init.body)) as { query: string };
    if (query.includes("commentCreate")) return commented();
    lookups += 1;
    return lookups === 1 ? json({ errors: [{ message: "nope" }] }, 401) : existing();
  });
  const result = await sink.submit(entry);
  assert.equal(result.commentId, "comment-1");
  assert.equal(calls.filter(isToken).length, 2);
  const retried = at(
    calls.filter((c) => !isToken(c)),
    1,
  );
  assert.equal(header(retried, "authorization"), "Bearer tok-2");
});

test("a second 401 throws and does not loop", async () => {
  const { calls, sink } = setup((url) =>
    url === "https://api.linear.app/oauth/token" ? token("tok") : json({}, 401),
  );
  await assert.rejects(sink.submit(entry), FeedbackSinkError);
  assert.equal(calls.length, 4);
});

test("a non-401 error response throws FeedbackSinkError", async () => {
  const { sink } = setup((url) =>
    url === "https://api.linear.app/oauth/token" ? token("tok") : json({}, 500),
  );
  await assert.rejects(sink.submit(entry), FeedbackSinkError);
});

test("GraphQL errors in a 200 response throw", async () => {
  const { sink } = setup((url) =>
    url === "https://api.linear.app/oauth/token"
      ? token("tok")
      : json({ errors: [{ message: "bad" }] }),
  );
  await assert.rejects(sink.submit(entry), FeedbackSinkError);
});

test("a failed commentCreate throws", async () => {
  const { sink } = setup((url, init) => {
    if (url === "https://api.linear.app/oauth/token") return token("tok");
    const { query } = JSON.parse(String(init.body)) as { query: string };
    if (query.includes("commentCreate"))
      return json({ data: { commentCreate: { success: false, comment: null } } });
    return existing();
  });
  await assert.rejects(sink.submit(entry), FeedbackSinkError);
});

test("a token endpoint failure throws", async () => {
  const { sink } = setup(() => json({ error: "invalid_client" }, 400));
  await assert.rejects(sink.submit(entry), FeedbackSinkError);
});

test("a network failure throws FeedbackSinkError", async () => {
  const sink = createLinearSink({
    clientId: "c",
    clientSecret: SECRET,
    teamId: "t",
    fetchImpl: async () => {
      throw new TypeError(`boom ${SECRET}`);
    },
  });
  await assert.rejects(sink.submit(entry), FeedbackSinkError);
});

test("the secret and tokens never appear in a thrown message", async () => {
  const { sink } = setup((url) =>
    url === "https://api.linear.app/oauth/token"
      ? json({ error: `bad secret ${SECRET}`, access_token: "tok-leak" }, 400)
      : json({}, 500),
  );
  const err = await sink.submit(entry).then(
    () => null,
    (e: unknown) => e,
  );
  assert.ok(err instanceof FeedbackSinkError);
  assert.equal(err.message.includes(SECRET), false);
  assert.equal(err.message.includes("tok-leak"), false);
});

test("submit always returns a promise", () => {
  const { sink } = setup(route({ lookup: existing }));
  assert.ok(sink.submit(entry) instanceof Promise);
});

test("sinks do not share a token cache", async () => {
  const a = setup(route({ lookup: existing }));
  const b = setup(route({ lookup: existing }));
  await a.sink.submit(entry);
  await b.sink.submit(entry);
  assert.equal(a.calls.filter(isToken).length, 1);
  assert.equal(b.calls.filter(isToken).length, 1);
});

test("a network failure message carries neither the secret, a token nor the cause", async () => {
  const sink = createLinearSink({
    clientId: "c",
    clientSecret: SECRET,
    teamId: "t",
    fetchImpl: async () => {
      throw new TypeError(`boom ${SECRET}`);
    },
  });
  const err = await sink.submit(entry).then(
    () => null,
    (e: unknown) => e,
  );
  assert.ok(err instanceof FeedbackSinkError);
  assert.equal(err.message.includes(SECRET), false);
  assert.equal(err.message.includes("tok-1"), false);
  assert.equal(err.message.includes("boom"), false);
});

test("a 401 on commentCreate after issueCreate retries without creating a second issue", async () => {
  let tokens = 0;
  let creates = 0;
  let comments = 0;
  let lookups = 0;
  const { sink } = setup((url, init) => {
    if (url === "https://api.linear.app/oauth/token") return token(`tok-${++tokens}`);
    const { query } = JSON.parse(String(init.body)) as { query: string };
    if (query.includes("issueCreate")) {
      creates += 1;
      return created();
    }
    if (query.includes("commentCreate")) {
      comments += 1;
      return comments === 1 ? json({}, 401) : commented();
    }
    lookups += 1;
    return lookups === 1 ? none() : existing("issue-new");
  });
  const result = await sink.submit(entry);
  assert.equal(result.commentId, "comment-1");
  assert.equal(tokens, 2);
  assert.equal(creates, 1);
  assert.equal(comments, 2);
});
