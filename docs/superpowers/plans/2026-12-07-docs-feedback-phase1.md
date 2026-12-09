# Docs feedback, Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every page of the public docs gets a four-face rating row with an optional free-text box, written as Linear comments by a router endpoint that a manifest item can switch off.

**Architecture:** A `feedback` manifest item (read through `/versions.json`) gates both halves: the client row in `@coder/docs-ui` renders only when it is enabled, and a router route handler (`apps/router/lib/feedback-handler.ts`) answers `503` otherwise. The handler validates, rate-limits, sanitises and writes through a `FeedbackSink` interface whose only Phase 1 implementation is a Linear OAuth app writing comments on a per-page rollup issue in the `DOCFBK` team.

**Tech Stack:** TypeScript, zod (already used by the manifest), Next route handlers (router), React client components with jsdom tests (docs-ui), `node --test` with `tsx`, Linear GraphQL, `@vercel/firewall` for the per-IP-per-page limit.

**Spec:** `docs/superpowers/specs/2026-09-22-docs-feedback-design.md` (Phase 1 only; Phase 2 and later are out of scope). "Phase 1 build calls" in its section 5 are binding.

## Global Constraints

- No new third-party script, frame or connect origin in the page, and no change to the public CSP (`script-src 'self' 'unsafe-inline'`).
- No cookie, no `localStorage` beyond the reader's own last answer per page, under key `coder-docs-feedback:<version>:<path>`, wrapped in `try` and `catch`.
- The widget adds no inline `style` (repository rule) and no layout shift (cumulative layout shift stays 0).
- The handler accepts `POST` and `application/json` only, emits no `Access-Control-Allow-Origin`, caps the body at 8 KiB, and rejects unknown top-level fields.
- Limits: `opinion` is one of `hate`, `not-great`, `okay`, `love`; `message` is 0 to 2,000 characters after NFC normalisation, control characters other than newline and tab removed, at most 3 URLs, rejected if under 40% letters and digits (Unicode `\p{L}` and `\p{N}`), and a rating-only request has an empty message; `page.path` is at most 512 characters and passes the router's path-safety rules.
- Rate limits: 5 per IP per 10 minutes at the edge, 3 per IP per page per hour in the handler, 600 accepted per hour overall.
- Reader text reaches Linear only inside a code fence one backtick longer than the longest backtick run in it, after `@` becomes `＠` (U+FF20), a `#` before digits becomes `＃` (U+FF03) and `<` becomes `&lt;`.
- The title is `Feedback: /<versionSegment(id)>/<path>` built only from validated fields, and the page URL is rebuilt from `https://coder.com`, `ROUTER_BASE_PATH` and `versionSegment`, never from the client.
- The handler never logs the message, the IP, or any header, and fails closed (`503`) when the manifest is unavailable or the `feedback` item is malformed.
- Hidden is the widget's only failure mode; Security's sign-off gates enabling the item in Production, not merging.
- Tests follow AGENTS.md: render into jsdom, assert one element's `textContent` or `getAttribute` with `node:assert/strict`, call `guardDomAssertions()` in any new jsdom preload, name test files after their module, and run each new test red before the code.
- Code comments are at most one short line; no ticket IDs in code, comments or commits; commits are Conventional Commits ending `Assisted-by: AI`.
- Release packages must not use a Node-24-only API (they build on Node 22.12).

## Review Focus

1. A reader message containing triple backticks or a longer backtick run must not break out of its fence (Task 3).
2. A message in a non-Latin script must be accepted, and an emoji-only message must be rejected by the 40% rule, while an empty message with a rating is accepted (Task 2).
3. A request without `Content-Length` (chunked) that streams past 8 KiB must be refused with `413` before it is parsed (Task 6).
4. The rating request and the text request that `follows` it must each count once against every limit, and Skip must send nothing (Tasks 6 and 8).
5. Feedback that arrives after Nick closed the rollup issue must create a new open issue, and a malformed manifest item must read as off, never as on (Tasks 1 and 4).

## File Structure

- `packages/docs-manifest/src/items.ts`, `versions-document.ts`, `write.ts`, `safe-urls.ts`: the `feedback` item, its entry in `/versions.json`, and strict write validation.
- `apps/router/lib/feedback-payload.ts`: request validation (`parseFeedbackPayload`).
- `apps/router/lib/feedback-render.ts`: sanitiser and Linear comment body.
- `apps/router/lib/feedback-linear.ts`: `FeedbackSink` and `createLinearSink`.
- `apps/router/lib/feedback-rate-limit.ts`: `RateLimiter` and `createRateLimiter`.
- `apps/router/lib/feedback-handler.ts` and `feedback.ts`: the handler and its per-isolate instance; `apps/router/app/api/feedback/route.ts`: the root route.
- `apps/router/lib/paths.ts`, `archive-handler.ts`: the `"feedback"` own route.
- `packages/docs-ui/src/feedback-row.tsx`, `feedback-button.tsx`, `versions-document-client.ts`: the widget and the shared document type.
- `packages/docs-next/src/page.tsx`, `page-actions.tsx`: placement and the actions-row button; `apps/docs` wiring.
- `apps/router/README.md`, `AGENTS.md`-adjacent runbook text: operations.

## Preconditions (done by Nick, not by tasks)

- Set the `DOCFBK` team to private in Linear (it shows `public`).
- Create the Linear OAuth app with `client_credentials`, scopes `read`, `issues:create`, `comments:create`, team access limited to `DOCFBK`; put `LINEAR_CLIENT_ID`, `LINEAR_CLIENT_SECRET`, `LINEAR_TEAM_ID` in the router project's Production environment only.
- Ask Security to review (Phase 1 questions 1 to 5 in the spec); the `feedback` item stays unset until they sign off.

## PR grouping

One PR per group, merged in order: A = Task 1; B = Tasks 2 to 7 (dormant, nothing renders it); C = Tasks 8 to 10; D = Task 11.

---

### Task 1: The `feedback` manifest item and `/versions.json` field

**Files:**
- Modify: `packages/docs-manifest/src/items.ts`, `versions-document.ts`, `write.ts`, `safe-urls.ts`
- Test: `items.test.ts`, `versions-document.test.ts`, `write.test.ts` in the same folder

**Interfaces:**
- Produces: `FEEDBACK_KEY = "feedback"`, `feedbackItemSchema`, `type FeedbackItem = { enabled: boolean; muted: string[]; message?: string }`, `parseFeedbackItem(value: unknown): FeedbackItem` (strict, throws `ManifestParseError`), `Manifest.feedback: FeedbackItem | undefined`, `type FeedbackEntry = { enabled: boolean; muted: string[]; message: string | null }`, `VersionsDocument.feedback: FeedbackEntry | null`, `isSafeFeedbackPath(path: string): boolean` in `safe-urls.ts`.

- [ ] **Step 1: Write the failing tests.** In `items.test.ts`: a valid `{ enabled: true, muted: ["/v2.36/admin/users/"], message: "Paused." }` parses; `parseManifestItems({ feedback: { enabled: "yes" } })` returns `manifest.feedback === undefined` without throwing (hidden is the failure mode); a muted entry `"/v2.36/../x"`, `"//x"`, `"x"` (no leading slash), `"/a\\b"` or one over 512 characters makes the item malformed; `message` over 200 characters is malformed. In `versions-document.test.ts`: `assembleVersionsDocument` gives `feedback: null` when unwritten and `{ enabled, muted, message: null }` when written, and `schemaVersion` stays `1`. In `write.test.ts`: `writeManifestItems` with a malformed `feedback` write rejects (strict), as banner does.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-manifest test`; expect failures naming `feedback`.
- [ ] **Step 3: Implement** the schema as a `z.looseObject` beside `bannerItemSchema`, with `muted` entries refined by `isSafeFeedbackPath` (leading `/`, at most 512 characters, no empty, `.` or `..` segment, no backslash, no `%2e`, `%2f` or `%5c`, reusing `isUnsafePathSegment` from `path-safety.ts`); tolerate a malformed value in `applyItem` exactly as `banner` does; add the strict check to `writeManifestItems`; export from `index.ts` through the existing `export *` lines.
- [ ] **Step 4: Run to verify pass.** `pnpm --filter @coder/docs-manifest test` and `pnpm --filter @coder/docs-manifest typecheck`; expect PASS.
- [ ] **Step 5: Commit.** `feat(docs-manifest): add the feedback switch item and versions.json field`

### Task 2: Request validation

**Files:**
- Create: `apps/router/lib/feedback-payload.ts`; Test: `feedback-payload.test.ts`

**Interfaces:**
- Consumes: `isUnsafePathSegment` and `LINE_ID_PATTERN`, `TAG_ID_PATTERN`, `DEV_ID` from `@coder/docs-manifest`.
- Produces: `type FeedbackRating = "hate" | "not-great" | "okay" | "love"`; `interface FeedbackPayload { kind: "page"; opinion: FeedbackRating; message: string; page: { version: string; path: string }; submission: string; follows: string | null; hp: string; elapsedMs: number; widget: 1 }`; `parseFeedbackPayload(body: unknown): FeedbackPayload`, throwing `FeedbackPayloadError` (with `reason: string`).

- [ ] **Step 1: Write the failing tests** using the spec's example payload as the valid case. Assert: unknown top-level field rejected (`reason` contains `unknown field`); opinion `"meh"` rejected; `message: ""` with a rating accepted; a 2,001-character message rejected; a Japanese 30-character message accepted; `"😀😀😀😀😀"` rejected by the 40% rule; four URLs rejected; a message of only a URL rejected; control characters (U+0000, U+202E) stripped and `\n` and `\t` kept; NFC normalisation applied (`"é"` becomes `"é"`); `page.version` must match `^\d+\.\d+$`, `^\d+\.\d+\.\d+$` or `main`; `page.path` with `//`, `..`, `%2f` or a backslash or over 512 characters rejected; `widget: 2` rejected; `submission` must match `^[a-z0-9]{6,32}$`.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-router test`; expect a missing-module failure.
- [ ] **Step 3: Implement** `parseFeedbackPayload` with a strict zod object and the exported signature above; normalise and strip in a transform before the length and ratio checks; the version grammar and path rules come from the manifest package, not copies.
- [ ] **Step 4: Run to verify pass.** Same command; expect PASS.
- [ ] **Step 5: Commit.** `feat(router): validate reader feedback payloads`

### Task 3: Sanitiser and comment body

**Files:**
- Create: `apps/router/lib/feedback-render.ts`; Test: `feedback-render.test.ts`

**Interfaces:**
- Produces: `sanitizeFeedbackText(text: string): { text: string; redactions: string[] }`; `renderFeedbackComment(input: { rating: FeedbackRating; text: string; pageUrl: string; version: string; follows: string | null }): string`; `feedbackTitle(versionId: string, path: string): string`.

- [ ] **Step 1: Write the failing tests.** Fence: text with a run of 3 backticks yields a fence of 4 and a run of 5 yields 6, and the rendered body contains the text verbatim between fences (Review Focus 1). Escapes: `"@jess #123 <b>"` renders `"＠jess ＃123 &lt;b>"` inside the fence; `#hashtag` is untouched. Secrets: `ghp_` plus 36 characters, `AKIA` plus 16, `xoxb-1-2`, a JWT (`eyJ…`), a PEM header and a Coder session token (ten, a hyphen, twenty-two, as a whole token) each become `[redacted: looks like a <kind> token]`, each is redacted in the middle of a sentence, at either end of the text, next to punctuation and inside a code fence or link, `redactions` names the kinds, and the body then starts with a `contains-secret` note. Title: `feedbackTitle("2.37", "/admin/users/")` is `Feedback: /v2.37/admin/users/` and `feedbackTitle("2.37.1", "/x/")` uses `@v2.37.1` (through `versionSegment`). `follows` non-null adds a line naming the earlier submission.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-router test`; expect a missing-module failure.
- [ ] **Step 3: Implement** the three functions as pure functions; take `versionSegment` from `@coder/docs-manifest/version-segment`, never hand-build a segment (`version-segment-scan.test.ts` fails on one).
- [ ] **Step 4: Run to verify pass.** Same command; expect PASS.
- [ ] **Step 5: Commit.** `feat(router): render sanitised feedback comments`

### Task 4: The Linear sink

**Files:**
- Create: `apps/router/lib/feedback-linear.ts`; Test: `feedback-linear.test.ts`

**Interfaces:**
- Consumes: `renderFeedbackComment`, `feedbackTitle` (Task 3).
- Produces: `interface FeedbackSink { submit(entry: { title: string; body: string }): Promise<{ commentId: string }> }`; `createLinearSink(config: { clientId: string; clientSecret: string; teamId: string; fetchImpl?: typeof fetch }): FeedbackSink`.

- [ ] **Step 1: Write the failing tests** with a fake `fetchImpl` that records requests. Assert: the first call posts `grant_type=client_credentials` with scopes `read issues:create comments:create` to `https://api.linear.app/oauth/token` and the token is reused on the next submit; a `401` from the API mints a new token once and retries once; an open issue with the exact title in the team gets `commentCreate` and no `issueCreate`; no open issue (the lookup filters out completed and canceled states) gets `issueCreate` then `commentCreate` (Review Focus 5); the lookup filters by team id and exact title, never a fuzzy search; a non-401 error response throws `FeedbackSinkError`; the secret never appears in a thrown message.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-router test`; expect a missing-module failure.
- [ ] **Step 3: Implement** `createLinearSink` with the token cached per isolate; the issue is created with the team's default status and no labels; the response carries only the comment id.
- [ ] **Step 4: Run to verify pass.** Same command; expect PASS.
- [ ] **Step 5: Commit.** `feat(router): write feedback to Linear as an OAuth app`

### Task 5: Rate limiting

**Files:**
- Create: `apps/router/lib/feedback-rate-limit.ts`; Test: `feedback-rate-limit.test.ts`; Modify: `apps/router/package.json` (add `@vercel/firewall`)

**Interfaces:**
- Produces: `interface RateLimiter { allow(key: string, limit: number, windowMs: number): Promise<boolean> }`; `createRateLimiter(options?: { now?: () => number; firewall?: (key: string) => Promise<boolean> }): RateLimiter`.

- [ ] **Step 1: Write the failing tests** with a fake clock: the fourth call inside one window on the same key is refused and a call after the window is allowed; different keys do not share a bucket; with `firewall` supplied, a `false` from it refuses and an error from it falls back to the in-isolate bucket rather than allowing everything.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-router test`; expect a missing-module failure.
- [ ] **Step 3: Implement** the in-isolate token bucket and the optional `@vercel/firewall` `checkRateLimit` adapter; run `pnpm install` so the lockfile records the dependency.
- [ ] **Step 4: Run to verify pass.** Same command; expect PASS.
- [ ] **Step 5: Commit.** `feat(router): rate limit feedback per page and overall`

### Task 6: The handler

**Files:**
- Create: `apps/router/lib/feedback-handler.ts`, `apps/router/lib/feedback.ts`; Test: `feedback-handler.test.ts`

**Interfaces:**
- Consumes: Tasks 1 to 5; `ManifestReader` from `@coder/docs-manifest`.
- Produces: `createFeedbackHandler(deps: { getReader: () => ManifestReader; sink: FeedbackSink; limiter: RateLimiter; allowedOrigins: string[]; basePath: string; now?: () => number }): (request: Request) => Promise<Response>`; `getFeedbackHandler(): (request: Request) => Promise<Response>` in `feedback.ts` reading `LINEAR_*` and `FEEDBACK_ALLOWED_ORIGINS` (default `https://coder.com`), with `get` and `create` memoised per isolate like `getReleasesHandler`.

- [ ] **Step 1: Write the failing tests** with a fake reader, sink and limiter. Assert: `GET` is `405` with `Allow: POST`; `text/plain` is `415`; a body over 8 KiB is `413` including a chunked body with no `Content-Length` that streams past the cap (Review Focus 3); a disallowed `Origin` or `Sec-Fetch-Site: cross-site` is `403`; the manifest reader throwing, the `feedback` item missing, `enabled: false` and a malformed item are each `503` without calling the sink; a `muted` page is `403`; a filled `hp` or an `elapsedMs` under 800 answers `202` and never calls the sink; the global, per-IP and per-IP-per-page limiters each return `429` with `Retry-After`; a rating-only request writes one comment and a following text request carrying `follows` writes a second, each calling the limiter once (Review Focus 4); `page.version` absent from the manifest is `400`; the response and every thrown path never contain the message text, and `console.error` and `console.info` calls contain no message, IP or header (spy and assert); one structured outcome line per request with outcome in `accepted`, `rejected:<reason>`, `rate-limited`, `disabled`, `upstream-error`; there is no `Access-Control-Allow-Origin` header on any response.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-router test`; expect a missing-module failure.
- [ ] **Step 3: Implement** `createFeedbackHandler`; the IP comes from `ipAddress(request)` in `@vercel/functions` (injectable for tests; an undefined result falls into one shared `unknown` bucket per page) for limiter keys only and is never stored or logged, and a submission for a page the version's archive does not hold is refused (`404`, `unknown-page`; a store failure is `503` with `Retry-After`) after the mutes, Origin and Referer checks and before any limiter; if the router sees a single shared address the per-IP-per-page key becomes the page alone with a higher limit, selected by an env var `FEEDBACK_SHARED_EGRESS=1`, which the rollout step below sets only after the check there.
- [ ] **Step 4: Run to verify pass.** Same command; expect PASS.
- [ ] **Step 5: Commit.** `feat(router): add the reader feedback handler`

### Task 7: Routing

**Files:**
- Modify: `apps/router/lib/paths.ts`, `apps/router/lib/archive-handler.ts`, `apps/router/lib/archive-handler.test.ts`, `apps/router/lib/paths.test.ts` (create if absent)
- Create: `apps/router/app/api/feedback/route.ts`

**Interfaces:**
- Consumes: `getFeedbackHandler` (Task 6).
- Produces: `RouterOwnRoute` gains `"feedback"`; `routerOwnRoute("/api/feedback")` and `"/api/feedback/"` return `"feedback"`; `ArchiveHandlerDeps` gains `feedback?: (request: Request) => Promise<Response>`.

- [ ] **Step 1: Write the failing tests.** `routerOwnRoute` returns `"feedback"` for both spellings and `null` for `/api/feedbacks`; under a base path, `POST /docs/api/feedback` reaches the injected `feedback` dep, while `POST /docs/anything-else` is still `405 Allow: GET, HEAD` and `GET /docs/api/feedback` is `405 Allow: POST`; without a base path the root route handler answers `POST` and its module exports `dynamic = "force-dynamic"`.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-router test`; expect failures.
- [ ] **Step 3: Implement** the new own route and dispatch it before the catch-all's method check at `archive-handler.ts` (the `405` at line 122 today comes first); add `route.ts` with `export const dynamic = "force-dynamic"` and `POST` delegating to `getFeedbackHandler()`.
- [ ] **Step 4: Run to verify pass.** `pnpm --filter @coder/docs-router test` and `pnpm --filter @coder/docs-router typecheck`; expect PASS.
- [ ] **Step 5: Commit.** `feat(router): route /api/feedback ahead of the read-only method check`

### Task 8: The widget

**Files:**
- Create: `packages/docs-ui/src/feedback-row.tsx`, `feedback-button.tsx`; Test: `feedback-row.test.tsx`, `feedback-button.test.tsx`
- Modify: `packages/docs-ui/src/versions-document-client.ts` (type and validate `feedback`), `index.ts`

**Interfaces:**
- Consumes: `useVersionsDocument(url)` from `versions-document-client.ts`.
- Produces: `FeedbackRow(props: { versionsUrl: string; endpoint: string; version: string; path: string }): ReactElement | null` rendering `<section id="docs-feedback" aria-labelledby>`; `FeedbackButton(props: { versionsUrl: string }): ReactElement | null`; `VersionsDocumentShape.feedback: { enabled: boolean; muted: string[]; message: string | null } | null`.

- [ ] **Step 1: Write the failing tests.** The row renders nothing while loading, on a failed fetch and when `feedback` is null or disabled; a disabled item with a `message` shows only that text; a muted page shows "Feedback is closed for this page"; when enabled it shows four buttons whose accessible names are "Hate it", "Not great", "It's okay" and "Love it"; clicking one sends exactly one `POST` to `endpoint` with that opinion, an empty message, `follows: null`, a `submission` id and `widget: 1`, then shows the form; Send posts a second request with the typed message and `follows` set to the first `submission`; Skip posts nothing and collapses the form (Review Focus 4); the textarea has `maxLength` 2000 and the line "Please don't include personal or account information."; a failed `fetch` shows "Couldn't send feedback" and keeps the text, and a `429` or `503` shows "Feedback is busy, try again later."; the form carries a visually hidden input named `hp` that is `aria-hidden`, has `tabindex="-1"` and is sent empty, and each request carries `elapsedMs` since mount; a reload shows the chosen face from storage and a throwing `localStorage` just shows the question; the markup has no `style` attribute and no field named email. The button renders only when the document enables feedback and a click focuses `#docs-feedback`. A feedback document with the wrong shape counts as absent (hidden).
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-ui test`; expect failures.
- [ ] **Step 3: Implement** both components with Tailwind classes only, focus-visible states, targets of at least 24 by 24 pixels (44 under `pointer: coarse`), `prefers-reduced-motion` honoured and no motion; stack below the `sm` breakpoint; import from `@coder/docs-config/client`, never the package root.
- [ ] **Step 4: Run to verify pass.** `pnpm --filter @coder/docs-ui test` and `pnpm --filter @coder/docs-ui typecheck`; expect PASS.
- [ ] **Step 5: Commit.** `feat(docs-ui): add the feedback row and its page-actions button`

### Task 9: Placement and wiring

**Files:**
- Modify: `packages/docs-next/src/page.tsx`, `page-actions.tsx`, their tests; `apps/docs/lib/versioned-shell.tsx` and the page route that calls `createDocsPage` (read both to find where the version and slug resolve)

**Interfaces:**
- Consumes: `FeedbackRow`, `FeedbackButton` (Task 8).
- Produces: `DocsPageOptions.feedback?: (page: { slug: string[] }) => ReactNode`, rendered after the article body and before previous and next pagination; `PageActionsOption` gains `feedback?: boolean` (default `false`).

- [ ] **Step 1: Write the failing tests.** The page renders the `feedback` node after the body and before the pager; with no option nothing is rendered; `PageActions` renders the button only with `feedback: true`; the offline export's options never set either.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-next test`; expect failures.
- [ ] **Step 3: Implement** the option and its placement; in `apps/docs`, pass `feedback` from the same resolved version and slug the banner uses, with `endpoint` `${basePath}/api/feedback` and `versionsUrl` the existing `${basePath}/versions.json`; `page.version` is the manifest id (the mainline line's id on the root site), `page.path` is the slug joined with a trailing slash.
- [ ] **Step 4: Run to verify pass.** `pnpm --filter @coder/docs-next test`, `pnpm --filter @coder/docs-site typecheck`, and `pnpm turbo run build --filter='./packages/*'`; expect PASS.
- [ ] **Step 5: Commit.** `feat(docs): place the feedback row at the end of each page`

### Task 10: Fixtures, accessibility and the offline guarantee

**Files:**
- Modify: `apps/docs/scripts/a11y-axe-helpers.mjs` (page list), the fixture `versions.json` source used by `a11y-axe.mjs` and `stitch-parity.e2e.mjs` (find with `rg versions.json apps/docs/scripts`); Create: `apps/offlinedocs/scripts/no-feedback.test.mjs`

- [ ] **Step 1: Write the failing checks.** The axe pass includes a fixture page whose `versions.json` has `feedback.enabled: true` and the row visible, and passes with no allowlist entry; `no-feedback.test.mjs` parses the built offline export's HTML with `DOMParser` and asserts no element has `id="docs-feedback"` and the bundle references no `/api/feedback`.
- [ ] **Step 2: Run to verify they fail.** `pnpm --filter @coder/docs-site a11y:axe` and `node --test apps/offlinedocs/scripts/no-feedback.test.mjs`; expect the row missing and the test failing before the wiring is added.
- [ ] **Step 3: Implement** the fixture `versions.json` field and the page-list entry; wire `no-feedback.test.mjs` into the `offline export on webpack` CI job.
- [ ] **Step 4: Run to verify pass.** The same two commands; expect PASS.
- [ ] **Step 5: Commit.** `test(docs): cover the feedback row in the axe pass and keep it out of the offline export`

### Task 11: Operations

**Files:**
- Modify: `apps/router/README.md`, `ARCHITECTURE.md` (one short subsection)

- [ ] **Step 1: Write the runbook** in the router README: the four environment variables and their Production-only scope; the 90-day rotation of the Linear client secret (which revokes outstanding tokens) and the redeploy; the kill-switch commands (`pnpm --filter @coder/docs-manifest manifest write --file feedback-off.json` with `{"feedback":{"enabled":false,"muted":[]}}`, effective within the router's 60-second cache window); how to mute a page; where feedback lands and how Nick triages it.
- [ ] **Step 2: Verify** with `./node_modules/.bin/oxfmt apps/router/README.md ARCHITECTURE.md`; expect no diff.
- [ ] **Step 3: Commit.** `docs(router): add the feedback runbook`

## Rollout (after the PRs merge, done by Nick with the commands from the README)

1. Confirm coder.com's rewrite forwards `POST /docs/api/feedback` to the router, with the router's own test host as the origin, before enabling anything.
2. Check whether the router sees the reader's IP: send two requests from two networks and compare the per-IP-per-page key counts in a preview; set `FEEDBACK_SHARED_EGRESS=1` only if both land on one address.
3. Add the Vercel WAF rule on coder.com (5 per IP per 10 minutes on `POST /docs/api/feedback`).
4. After Security signs off, write `{"feedback":{"enabled":true,"muted":[]}}` with the manifest CLI.
5. Submit one rating and one text from a browser and find both comments on the rollup issue in `DOCFBK`.

## Self-Review

- **Spec coverage:** goal, kill switch and muted (Tasks 1, 6), widget and placement (8, 9), the two-request flow (6, 8), sanitiser, escapes, secrets and title (3), Linear write and closed-rollup rule (4), limits and rate limits (2, 5, 6), routing ahead of the 405 (7), previews, axe and offline guarantee (10), runbook and rotation (11), Security gating and WAF (Rollout). The deferred items (email, passages, Slack, BotID, proof-of-interaction token) have no task by design.
- **Type consistency:** `FeedbackRating`, `FeedbackPayload`, `FeedbackSink`, `RateLimiter`, `FeedbackItem`, `FeedbackEntry` and `createFeedbackHandler` carry the same names in every task that uses them.
- **Proportion:** the plan is shorter than the spec and holds signatures, test names with their assertions and spec values; bodies are left to the implementer.
