export interface FeedbackSink {
  submit(entry: { title: string; body: string }): Promise<{ commentId: string }>;
}

export class FeedbackSinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FeedbackSinkError";
  }
}

const TOKEN_URL = "https://api.linear.app/oauth/token";
const GRAPHQL_URL = "https://api.linear.app/graphql";
export const LINEAR_SCOPES = ["read", "issues:create", "comments:create"] as const;
const TIMEOUT_MS = 5000;

const FIND_OPEN_ISSUE = `query FeedbackIssue($teamId: ID!, $title: String!) {
  issues(
    first: 1
    filter: {
      team: { id: { eq: $teamId } }
      title: { eq: $title }
      state: { type: { nin: ["completed", "canceled"] } }
    }
  ) {
    nodes {
      id
    }
  }
}`;

const CREATE_ISSUE = `mutation FeedbackIssueCreate($teamId: String!, $title: String!) {
  issueCreate(input: { teamId: $teamId, title: $title }) {
    success
    issue {
      id
    }
  }
}`;

const CREATE_COMMENT = `mutation FeedbackCommentCreate($issueId: String!, $body: String!) {
  commentCreate(input: { issueId: $issueId, body: $body }) {
    success
    comment {
      id
    }
  }
}`;

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

class Unauthorized extends Error {}

export function createLinearSink(config: {
  clientId: string;
  clientSecret: string;
  teamId: string;
  fetchImpl?: typeof fetch;
}): FeedbackSink {
  const doFetch = config.fetchImpl ?? fetch;
  let cached: string | null = null;

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new FeedbackSinkError("Linear request failed");
    }
  }

  async function mintToken(): Promise<string> {
    const res = await send(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        scope: LINEAR_SCOPES.join(","),
        client_id: config.clientId,
        client_secret: config.clientSecret,
      }).toString(),
    });
    if (!res.ok) throw new FeedbackSinkError(`Linear token request failed (${res.status})`);
    const body: unknown = await res.json().catch(() => null);
    const token = isRecord(body) ? str(body.access_token) : null;
    if (!token) throw new FeedbackSinkError("Linear token response had no access token");
    return token;
  }

  async function getToken(refresh: boolean): Promise<string> {
    if (refresh || cached === null) cached = await mintToken();
    return cached;
  }

  async function call(token: string, query: string, variables: Json): Promise<Json> {
    const res = await send(GRAPHQL_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
    });
    if (res.status === 401) throw new Unauthorized();
    if (!res.ok) throw new FeedbackSinkError(`Linear API request failed (${res.status})`);
    const body: unknown = await res.json().catch(() => null);
    if (!isRecord(body)) throw new FeedbackSinkError("Linear API returned an unreadable response");
    if (body.errors !== undefined) throw new FeedbackSinkError("Linear API returned errors");
    if (!isRecord(body.data)) throw new FeedbackSinkError("Linear API returned no data");
    return body.data;
  }

  async function run(token: string, entry: { title: string; body: string }) {
    const found = await call(token, FIND_OPEN_ISSUE, { teamId: config.teamId, title: entry.title });
    const issues = isRecord(found.issues) ? found.issues : null;
    const nodes = issues && Array.isArray(issues.nodes) ? issues.nodes : null;
    if (!nodes) throw new FeedbackSinkError("Linear issue lookup returned an unexpected shape");

    let issueId: string | null = null;
    const first: unknown = nodes[0];
    if (first !== undefined) {
      issueId = isRecord(first) ? str(first.id) : null;
      if (!issueId) throw new FeedbackSinkError("Linear issue lookup returned an unexpected shape");
    } else {
      const made = await call(token, CREATE_ISSUE, { teamId: config.teamId, title: entry.title });
      const create = isRecord(made.issueCreate) ? made.issueCreate : null;
      const issue = create && isRecord(create.issue) ? create.issue : null;
      issueId = create?.success === true && issue ? str(issue.id) : null;
      if (!issueId) throw new FeedbackSinkError("Linear issue creation failed");
    }

    const posted = await call(token, CREATE_COMMENT, { issueId, body: entry.body });
    const create = isRecord(posted.commentCreate) ? posted.commentCreate : null;
    const comment = create && isRecord(create.comment) ? create.comment : null;
    const commentId = create?.success === true && comment ? str(comment.id) : null;
    if (!commentId) throw new FeedbackSinkError("Linear comment creation failed");
    return { commentId };
  }

  return {
    async submit(entry) {
      try {
        return await run(await getToken(false), entry);
      } catch (error) {
        if (!(error instanceof Unauthorized)) throw error;
      }
      try {
        return await run(await getToken(true), entry);
      } catch (error) {
        if (error instanceof Unauthorized) throw new FeedbackSinkError("Linear rejected the token");
        throw error;
      }
    },
  };
}
