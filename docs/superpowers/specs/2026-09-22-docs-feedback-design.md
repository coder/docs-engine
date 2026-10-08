# Reader feedback on the beta docs: design and threat analysis

Status: draft for the security review meeting (Lisa, JD); nothing here is built.
Revised 2026-10-08 to match the router as it is now (no proxy, a catch-all route handler) and the decisions made on 2026-09-23; "Decisions since the first draft" in section 5 lists them.
Owner: Nick Vigilante.
Companions: `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` (the manifest, the router, `/versions.json`) and `docs/superpowers/specs/2026-09-15-beta-docs-banner-design.md` (the runtime switch this design copies).

## 1. Goal and non-goals

### The ask

The classic docs had a thumbs up/down and a "found an opportunity to improve our docs?" link; the beta at `coder.com/beta-docs` has neither.
Tracy Johnson's asks, as recorded in the Linear issue: dead simple, an optional way for the reader to be contacted, and Vercel's docs feedback as the model.
Nick's addition: Fumadocs' own feedback system, which lets a reader select a passage and comment on that passage rather than on the whole page.
The issue's design sketch already names the shape: Fumadocs' feedback component posting to an endpoint we control, the endpoint creating issues in a dedicated "docs feedback" Linear project so the main backlog stays clean, a honeypot field, a per-IP rate limit, and a security review before it goes public because it is an unauthenticated write into a system we care about.

### Goal

Every beta docs page carries a feedback control that a reader can use in under ten seconds without an account.
A submission lands where the docs team already works, with the page, the version, the reader's words, and, when the reader chose to give it, a way to reply.
The control can be switched off for every version at once, in a minute, without a rebuild or a deploy.
Nothing about it weakens the launch rules from the security review: no new npm publishing, no new third party in the page, no new origin in the Content Security Policy, and the router's credentials stay single-purpose.

### Non-goals

- Accounts, sign-in, or any identity beyond an optional self-declared email.
- Comment threads, replies visible to other readers, or any reader-visible record of what others said.
- Voting on or ranking pages in public; tallies are for the team.
- Analytics or session tracking; the widget records nothing until the reader acts, and sets no cookie.
- The "Edit this page" link that shares the Linear issue.
  It is presentation only, since the sync already records `source_url` per page (`packages/docs-next/src/page.tsx` passes it to the page actions as `githubUrl`), and it needs no endpoint and no security review, so it ships separately.
- Feedback for the offline export and the in-product docs; both render the same pages, but neither has the router in front of it, so the widget is not rendered there in any phase.

## 2. What readers see

### The models this copies

Vercel's docs (fetched `https://vercel.com/docs/getting-started-with-vercel` on 2026-09-22 and read the rendered HTML) end each page with a row reading "Was this helpful?" and four emoji buttons whose accessible names are "Select Hate it emoji", "Select Not great emoji", "Select It's okay emoji", and "Select Love it! emoji".
Choosing one opens a textarea with the placeholder "Your feedback..." and a "Send" button; there is no email or contact field in the markup, and the Geist design-system page for the component says submit closes the panel and returns focus rather than showing a thank-you toast.
Vercel's four-point emoji scale is what Tracy pointed at for feel, and it is the scale this design uses.

Fumadocs (`apps/docs/components/feedback/client.tsx` and `schema.ts` on the `dev` branch of `fuma-nama/fumadocs`, and the docs page `https://fumadocs.dev/docs/integrations/feedback`) ships two components.
`Feedback` is a page-level row reading "How is this guide?" with "Good" and "Bad" thumb buttons; choosing one expands a required textarea ("Leave your feedback...") and a Submit button, and after a submission the row shows "Thank you for your feedback!" with "View on GitHub" and "Submit Again".
`FeedbackText` wraps the page body: when the reader selects text inside one block, a small floating "Feedback" button appears under the selection; clicking it highlights the selection with the CSS Custom Highlight API and expands into a textarea with Submit and Close.
Both remember a submission per page (and per block) in `localStorage` under `docs-feedback-<pathname>` so the reader sees their previous answer instead of the form.
The payloads are `{ opinion: "good" | "bad", url, message }` for the page and `{ url, blockId, blockBody, message }` for a block, where `blockBody` is the selected text, and the handler returns `{ githubUrl? }`.

### The widget, Phase 1

A row at the end of the article body, after the last section and before the previous/next pagination, in the content column:

```
Was this page helpful?   [ 😞 ]   [ 🙁 ]   [ 🙂 ]   [ 😍 ]
```

The four buttons are, in order, "Hate it", "Not great", "It's okay", and "Love it"; each label is the button's accessible name and is shown as a tooltip, so the face is never the only cue.
The labels are placeholder copy, like the consent sentence below.

Choosing any answer records the vote immediately (so a reader who stops here has still told us something) and expands a small form beneath the row:

```
What could be better?  (optional)
[ textarea, 2,000 characters max, placeholder "Tell us what was missing, wrong, or confusing." ]

[ ] It's okay to contact me about this.
    Email  [ you@example.com ]
    We use your email only to follow up on this feedback and delete it when the follow-up is done. See coder.com/privacy.

[ Send ]   [ Skip ]
```

The email field is disabled until the checkbox is ticked, is validated as a plausible address, and is never required.
The consent sentence is the only copy on the form that Legal needs to approve; the wording above is a placeholder.
After Send the form collapses to one line: "Thanks. Your feedback went to the Coder docs team." with a "Send more" link that reopens an empty form.
The row remembers the vote for that page in `localStorage`, as Fumadocs does, so a reload shows the chosen face rather than a fresh question; storage access is wrapped in `try` and `catch` like the banner's, and a reader without storage simply sees the question again.
This storage is strictly functional (it holds the reader's own last answer for this page and nothing that identifies them), sets no cookie, and does not fall under Osano's consent categories on coder.com, which today gates analytics and marketing scripts.
The beta docs load coder.com's consent manager and tag manager only when `DOCS_ANALYTICS` is on (`packages/docs-config/src/analytics.ts`), which it is not on `coder.com/beta-docs` as of 2026-10-08; either way, this widget adds no script and does not depend on consent.

Placement and reachability: the row is the last thing in the article, so it is where a reader is when they have finished or given up.
A "Feedback" button also joins the page-actions row beside Copy Markdown and Open in (`packages/docs-next/src/page-actions.tsx`), so a reader who has not scrolled, or who uses a keyboard or a screen reader, reaches the same form from the top of the page; the button scrolls to and focuses the row.
The row is a `<section aria-labelledby>` with real `<button>` and `<form>` elements, visible focus, and no motion.

Mobile: the row stacks (question above the four faces, form full width) below the `sm` breakpoint, the textarea grows to fit, and the Send and Skip buttons sit side by side at the bottom of the form; nothing floats and nothing is a popover, so it works the same on a 375px viewport as on a desktop.

### Feedback on a specific passage, Phase 2

Fumadocs' unit is not the line but the block: `remark-block-id` (`packages/core/src/mdx-plugins/remark-block-id.ts`) gives every paragraph, list item, and image an `id` that is the base64url SHA-256 of the block's plain text, deduplicated per page by `github-slugger`, plus `data-block="feedback"`.
The docs page states the consequence: "remark-block-id generates a block ID from its content and order in the page, hence it is also possible to track the blocks from 3rd party services."
An id therefore survives edits elsewhere on the page and changes when the block's own words change, which is the right property for pointing at a version-specific paragraph.

We adopt the same mechanics in `@coder/docs-transforms`, after the sanitizer so that only sanitized text is hashed (verify: block ids are assigned in mdast as `hProperties.id`, not raw HTML, so `rehypeSanitizeCoderDocs`'s `user-content-` prefixing should not touch them, but this needs a test before it is relied on).
`FeedbackText`'s selection popover is ported into `@coder/docs-ui` under the repository's rules (no inline styles, no `next/*` imports); it rejects selections that span more than one block or contain a newline, exactly as upstream does.
The popover expands into the same form as the page row, prefilled with a quotation of the selected text, and the payload carries `blockId` and `selection` in addition to the page fields.
The reviewer sees the quoted passage, the block id, and a link to the page with `#<blockId>` so the block scrolls into view.

Two caveats from the upstream code.
The highlight uses `CSS.highlights` and `new Highlight(range)` without a feature check; older Safari and Firefox lack them, so our port guards the call and falls back to no highlight.
On touch devices a selection popover competes with the operating system's own selection menu, so the popover is gated to `(hover: hover) and (pointer: fine)` and touch readers use the page-actions "Feedback" button, which offers a "Quote a passage" affordance later if there is demand.

## 3. End-to-end data flow: three candidate backends

Every candidate shares the browser half, because the pages are a fully static export served from immutable Blob objects through `apps/router`, and the only code that runs per request on our side is the router.
The router has no middleware; every request is answered by a route handler (`apps/router/README.md`): `app/versions.json/route.ts` and `app/releases.json/route.ts` at the root, and the catch-all `app/[[...path]]/route.ts`, which serves the archive and the router's own routes when they arrive under `ROUTER_BASE_PATH`.
coder.com rewrites `/beta-docs/:path([A-Za-z0-9@._/-]*)` to the router (`apps/docs/README.md`, cutover step 4), so `POST https://coder.com/beta-docs/api/feedback` is same-origin for the reader.

The endpoint follows the pattern `/releases.json` set:

- A root route handler, `apps/router/app/api/feedback/route.ts`, serves `/api/feedback` where no base path is configured (previews and smoke tests); Next's routing prefers it over the catch-all, as it does for `versions.json`.
- Under a base path, `/beta-docs/api/feedback` reaches the catch-all, so `routerOwnRoute` in `apps/router/lib/paths.ts` gains a `"feedback"` value and `createArchiveHandler` (`apps/router/lib/archive-handler.ts`) dispatches it to the same handler.
- That dispatch must come before the catch-all's method check, which today answers any method other than `GET` and `HEAD` with `405 Allow: GET, HEAD` before it looks at the path.
  Every other path keeps that 405, and the feedback route answers only `POST`, so the archive stays read-only.
- Both entry points share one handler module in `apps/router/lib/`, so the validation and the kill switch cannot drift between them.

That coder.com's rewrite forwards a `POST` with its body intact is expected of a Vercel rewrite but not yet verified end to end; the Phase 1 smoke test covers it.

What the browser sends, in every candidate:

```json
{
  "kind": "page",
  "opinion": "not-great",
  "message": "The helm values table is missing CODER_OIDC_SCOPES.",
  "contact": { "email": "reader@example.com", "consent": true },
  "page": { "version": "2.36", "path": "/admin/users/" },
  "block": { "id": "…", "selection": "…" },
  "hp": "",
  "widget": 1
}
```

`page.version` and `page.path` are what the build already knows about itself (the banner's `version` and `slug` props); the server rebuilds the canonical URL from them after validating both against the manifest and the router's path-safety rules, and never trusts a client-supplied URL string.
`hp` is the honeypot field and must be empty.
No cookie is sent because none is set, and the request carries `Content-Type: application/json`, which forces a CORS preflight for any cross-origin caller.

### (a) Router endpoint writing to GitHub Discussions or Issues in a private repository via a GitHub App

```
reader's browser ──POST /beta-docs/api/feedback──▶ coder.com (Vercel rewrite)
                                                        │
                                                        ▼
                                             apps/router  route handler
                                             validate · rate limit · sanitise
                                                        │  JWT signed with app private key
                                                        ▼
                                             GitHub: mint installation token (1 h)
                                                        │  GraphQL createDiscussion / addDiscussionComment
                                                        ▼
                                  private repo coder/docs-feedback, category "Docs Feedback"
                                                        │
                                                        ▼
                                  reviewer: one Discussion per page, one comment per submission
```

This is Fumadocs' own backend (`apps/docs/lib/github.ts`): the handler authenticates as a GitHub App with `GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY`, looks up the app's installation on the repository, and uses an installation Octokit to search for a Discussion titled `Feedback for <pathname>` by `author:@me`, appending a comment when it exists and creating the Discussion otherwise.
GitHub's documentation confirms the token properties this design leans on: "The installation access token will expire after 1 hour", and at mint time "use the `repositories` or `repository_ids` body parameters to specify individual repositories" and "use the `permissions` body parameter to specify the permissions that the installation access token should have."

Secrets: the app id and private key live in the router project's Vercel environment for Production only, read at request time as `DOCS_GITHUB_TOKEN` is for `/releases.json`.
The reviewer sees a Discussion per page in a private repository, with the docs team subscribed; Slack sees it only if the repository's GitHub app posts to a channel.

| Pros                                                                                                          | Cons                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream reference implementation exists and is small (about 150 lines).                                      | GitHub is not the docs team's inbox; Linear is.                                                                                                        |
| Installation tokens are short-lived and scoped to one repository and the `discussions: write` permission.    | The private key that mints them is long-lived; rotation is manual.                                                                                      |
| The content lands next to the source repository's ecosystem.                                                  | `@mentions` in a Discussion body notify org members, and `owner/repo#123` references create backlinks; both are harassment and noise channels that need escaping. |
| GitHub secret scanning runs over the private repo's content for free.                                         | The email lands in a repository visible to everyone with read access to it; retention means editing or deleting comments by hand or by a scheduled job. |
| No new vendor; Coder already runs GitHub Apps.                                                                | A GitHub App with a private key is one more credential in the router's environment.                                                                      |

### (b) Router endpoint writing to Linear as an OAuth application (the Linear issue's proposal)

```
reader's browser ──POST /beta-docs/api/feedback──▶ coder.com (Vercel rewrite)
                                                        │
                                                        ▼
                                             apps/router  route handler
                                             validate · rate limit · sanitise
                                                        │  client_credentials → app actor token (cached per isolate)
                                                        ▼
                                             Linear GraphQL: issues(filter) → issueCreate / commentCreate
                                                        │
                                                        ▼
                                  Linear team "Docs Feedback" (DOCFBK), private, under Documentation
                                                        │
                                                        ▼
                                  reviewer: one rollup issue per page, one comment per submission;
                                  Linear's Slack integration posts new comments to #docs-feedback
```

The credential is a Linear OAuth application using the `client_credentials` grant (decided 2026-09-23), not a personal API key, so it is bound to no person and its writes appear as the app in Linear's audit trail.
Linear's OAuth documentation (`https://linear.app/developers/oauth-2-0-authentication`) states the properties this design relies on:

- The grant is for "server-to-server communication" and must be switched on for the app; the token is an app actor token, valid for 30 days, with no refresh token, and the server fetches a new one when a request returns `401`.
- The token "has access to all public teams in the workspace" by default, and the app's team access can be changed on the app's details page.
  Because `DOCFBK` is private, the app must be granted that team explicitly, and its access to every other team should be removed.
- Rotating the client secret immediately invalidates every client credentials token, which makes rotation an instant revocation as well.
- Scopes are chosen when the token is requested: `read` (to find a page's rollup issue), `issues:create`, and `comments:create`, and nothing else.

The handler mints a token on first use, caches it for the isolate's life, and mints again on a `401`.
Finding the rollup issue is an `issues` query filtered by team and exact title, not a fuzzy search, so a reader cannot steer a submission into another issue by its wording.
A submission costs one lookup and one create; the 600-per-hour global ceiling (below) keeps it well under Linear's documented API rate limits, whose exact figure for OAuth app tokens this document has not verified.

Secrets: `LINEAR_OAUTH_CLIENT_ID`, `LINEAR_OAUTH_CLIENT_SECRET`, and `LINEAR_FEEDBACK_TEAM_ID` in the router project's Production environment only.
The reviewer sees issues and comments in Linear with the page URL, version, opinion, the reader's words in a code fence, the quoted passage when there is one, and the email when consent was given; noteworthy comments are promoted by hand into real DOCS issues, which is what Tracy asked for.

| Pros                                                                                                              | Cons                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Lands in the tracker the team already triages, with Slack notifications from Linear's own integration.           | The client secret is long-lived; rotation is a manual re-issue and redeploy, though it revokes outstanding tokens at once.                 |
| Workspace-internal: no reader-visible surface, and no public backlinks or mention notifications outside Coder.   | The token's default team access is every public team; limiting it is a manual step that must be checked after setup.                      |
| Least privilege is real: three scopes, and team access limited to `DOCFBK` on the app's details page.             | Linear has no field-level access control, so a contact email is visible to every member of the private `DOCFBK` team.                    |
| Linear's Markdown is rendered inside the workspace only, which shrinks the injection blast radius.                 | Retention and deletion are by hand or by a scheduled script against the Linear API (no lifecycle rules).                                  |
| One vendor, already under contract (confirm the DPA covers reader PII in Linear, see open questions).             | Not a place the coder/coder contributor community can see, which is fine for private feedback but loses the "public discussion" option.   |

### (c) A hosted third party (Vercel-style widget, or a form service)

```
reader's browser ──POST──▶ vendor's endpoint (Formspree, Tally, Featurebase, Canny, or similar)
                                  │
                                  ▼
                       vendor dashboard, vendor email / Slack / Linear integration
```

Vercel's own widget is not a product; it is Vercel's Geist component posting to Vercel's backend, so "Vercel-style" here means a hosted form service with an embeddable widget or a POST endpoint.
Many such services either require their script on the page (a new `script-src` origin, and a new tracker under Osano) or accept a bare cross-origin POST from our own widget with a public form id, in which case the "secret" is not secret and the spam controls are the vendor's.
The router could proxy the POST so the page still only talks to `coder.com`, but that keeps all of the router's validation work and adds a vendor.

| Pros                                                        | Cons                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fastest to stand up; spam filtering and storage are theirs. | A new third party processing reader PII, against the launch rule of minimal third parties and requiring a DPA and a privacy-notice update.                            |
| Dashboards, tallies, and CSV export come for free.          | A script-tag widget breaks the `script-src 'self' 'unsafe-inline'` policy with no nonce path on a static host, and needs Osano consent gating.                       |
| No router code beyond an optional proxy.                    | A public form id is the only credential on the browser path; abuse control depends on the vendor's, and the team's triage moves to yet another inbox.                |

## 4. Threat model and protections

Assets: the Linear workspace (or the private repository) as a write target; the docs team's attention; readers' optional emails; the router's availability, which every docs page depends on; and the credentials the router holds.
Adversaries: drive-by form spammers, targeted floods and link spam, people using the free text to harass the team, and readers who paste secrets or personal data without meaning to.
The router already serves untrusted content with a documented invariant ("Security: the corpus is untrusted", `packages/docs-transforms/README.md`); this endpoint is the first path where the router accepts untrusted bytes and writes them somewhere, so the same posture applies in reverse: reader text reaches Linear or GitHub only through one validator and one sanitiser, or not at all.

Each protection below is marked P1 (launch) or later.

### Abuse

| Threat                                              | Protection                                                                                                                                                                                                                             | Phase |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Spam floods (one client, many submissions)          | Per-IP rate limit at the edge (below) plus a per-IP-per-page limit in the handler; per-page rollup issue so a flood fills one issue, not the team.                                                                                   | P1    |
| Link spam                                           | At most 3 URLs per message; messages that are only URLs are rejected; URLs are written as plain text inside a code fence so nothing is clickable in Linear or GitHub.                                                                   | P1    |
| Harassment via free text                            | Text is stored inside a code fence with Markdown neutralised, so it cannot embed images or formatting; the rollup issue can be closed and the page's feedback muted from the manifest (below) while the kill switch stays on elsewhere.  | P1    |
| Harassment aimed at a person through mentions       | `@` is escaped before writing; on GitHub a mention of an org member "will trigger a notification", so this is not optional there.                                                                                                       | P1    |
| Volume abuse that fills the reviewer's Slack        | Linear's Slack notifications post per issue or comment; the channel is dedicated (`#docs-feedback`) and the per-IP limit bounds the rate.                                                                                               | P1    |
| Repeat identical submissions                        | Drop a submission whose `(page, opinion, message)` hash matches one accepted in the last hour from the same IP; needs a small shared counter (see rate limiting) or a Blob ledger.                                                      | Later |

### Data protection

| Concern                                             | Protection                                                                                                                                                                                                                                      | Phase |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| PII volunteered in free text                        | The form says not to include personal or account data; the server redacts secret-shaped strings (below); the reviewer removes anything else by hand under the triage checklist.                                                                | P1    |
| The optional email                                  | Collected only with an explicit checkbox whose label states purpose and retention; validated as an address; stored only in the issue or comment it belongs to; not logged.                                                                     | P1    |
| Retention                                           | Contact emails are removed from Linear when the follow-up is done and at the latest 90 days after submission; a monthly scripted pass edits comments older than 90 days to strip the email line (Linear has no lifecycle rules).             | P1 policy, script later |
| Deletion requests                                   | A reader emails the address on the privacy page; the team searches the `DOCFBK` team for the address and deletes the comment; the runbook lives beside the router README.                                                                   | P1    |
| Jurisdiction (GDPR, CCPA)                           | Lawful basis: consent for the email, legitimate interest for anonymous feedback; Linear (or GitHub) as processor under Coder's existing agreement; the privacy notice gains a sentence on docs feedback.  Legal confirms; this document does not. | P1    |
| No third-party trackers                             | The widget loads no external script, sets no cookie, and stores only the reader's own last answer per page in `localStorage`; nothing changes under Osano.                                                                                     | P1    |
| Data minimisation on our side                       | The router stores nothing; it forwards and forgets.  The IP is used for the rate limit only and is neither written to Linear nor logged by our code (Vercel's request logs hold it under Vercel's own retention).                             | P1    |

### Transport and origin controls

The reader's request is same-origin (`coder.com` to `coder.com/beta-docs/api/feedback`) and carries no credentials, because the endpoint has no session to ride: there is nothing a classic CSRF gives an attacker beyond what a direct POST from their own machine gives.
The origin controls therefore exist to refuse embedding of the form in other sites and to keep the abuse surface to one shape, not to protect a session.

| Control                                                    | Detail                                                                                                                                                                                              | Phase |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Method and content type                                    | `POST` only, `Content-Type: application/json` only; anything else is `405` or `415`.  The JSON content type forces a CORS preflight for cross-origin callers, which the handler never answers.      | P1    |
| No CORS                                                    | The handler emits no `Access-Control-Allow-Origin`; the router's `/versions.json` sends `*` because it is a public read, and the feedback endpoint must not copy that header.                       | P1    |
| Origin and fetch metadata                                  | Require `Origin: https://coder.com` (and the router's own host during smoke tests) and `Sec-Fetch-Site: same-origin` or `same-site`; reject otherwise.  `Referer` is `strict-origin-when-cross-origin` and is used only to cross-check the claimed page path when present. | P1    |
| Body size                                                  | `Content-Length` and a streamed read capped at 8 KiB; larger bodies are `413`.                                                                                                                      | P1    |
| Proof-of-interaction token                                 | Clicking a thumb fetches a short-lived HMAC token bound to page and time; the POST must carry a token at least 3 seconds and at most 30 minutes old.  Replaces the client-clock timing check and doubles as a double-submit value. | Later |
| CSRF token                                                 | Not needed while the endpoint sets and reads no cookie; revisit if a session ever appears.                                                                                                          | n/a   |

### Rate limiting

| Layer                                                          | Detail                                                                                                                                                                                                                                                                                          | Phase |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Vercel WAF rate-limit rule, per IP, on the request path        | Vercel's WAF supports rate limiting on Pro with IP and JA4 as keys, fixed window, 10 s to 10 min windows, 40 rules per project, and a `429` default action with optional persistent block.  Rule: `POST` to `/beta-docs/api/feedback`, 10 requests per minute per IP, deny for 10 minutes on breach.  Its counters are per region, which the docs state plainly, so the in-function limit below backs it up. | P1    |
| Which project holds the rule                                   | The reader's IP is authoritative on the coder.com project, which terminates the connection; whether the router project sees the reader's IP or coder.com's egress after the rewrite is unverified (open question), so the rule goes on coder.com, and a mirror on the router only once that is confirmed.  | P1    |
| Per-IP-per-page limit in the handler                           | `@vercel/firewall`'s `checkRateLimit(ruleId, { request, rateLimitKey })` counts against a dashboard rule from code with a key we choose; key `ip:version:path`, 3 per 10 minutes.  Falls back to an in-isolate token bucket when the SDK is unavailable, accepting that isolates do not share memory. | P1    |
| Global ceiling                                                 | A second `checkRateLimit` with a constant key caps total accepted submissions at 600 per hour, under Linear's 2,500 requests per hour and well under what a reviewer can read; beyond it the handler returns `503` with `Retry-After` and the widget shows "Feedback is busy, try again later." | P1    |

### Bot mitigation

| Control                                                        | Detail                                                                                                                                                                                                                                                                   | Phase |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| Honeypot field                                                 | A visually hidden `website` input, excluded from the accessibility tree, must arrive empty; a filled honeypot returns `200` (so the bot learns nothing) and writes nothing.                                                                                                | P1    |
| Timing                                                         | The widget sends milliseconds since it mounted; under 2 seconds is treated like a filled honeypot.  Client-controlled, so a weak signal on its own; the proof-of-interaction token above replaces it.                                                                    | P1 (weak), token later |
| Vercel BotID, Basic level                                      | "An invisible CAPTCHA that protects against sophisticated bots without showing visible challenges", free on all plans at the Basic level; the client script is served through same-origin rewrites under `/149e9513-…/` so it needs no new CSP origin.  Adds a dependency (`botid`) and a client script to the docs build, so it is evaluated after launch on real traffic. | Later |
| Cloudflare Turnstile                                           | Requires `script-src https://challenges.cloudflare.com` and `frame-src https://challenges.cloudflare.com`: a new origin in the CSP and a new third party on every page, which the launch rules exclude.  Opt-in only if BotID proves insufficient, and then only on the endpoint's form, never page-wide. | Later, opt-in |
| Why no CAPTCHA by default                                      | A visible challenge on a docs feedback form costs more real submissions than the spam it stops, is an accessibility burden, and every hosted CAPTCHA is a third-party script; layered cheap controls first, a challenge only on evidence.                                | Decision |

### Input limits

| Field                 | Limit                                                                                                                                                              | Phase |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| `opinion`             | Exactly `hate`, `not-great`, `okay`, or `love`.                                                                                                                    | P1    |
| `message`             | 0 to 2,000 characters after NFC normalisation; control characters other than newline and tab removed; at most 3 URLs; rejected if under 40% letters and digits.    | P1    |
| `contact.email`       | At most 254 characters, one `@`, a dot in the domain, no whitespace; only read when `consent` is `true`.                                                            | P1    |
| `page.version`        | Must match a line, tag, or `main` id in the manifest (`parseManifestItems` output), using the same id grammar as `@coder/docs-manifest`; the URL segment is derived from it with `versionSegment`, never taken from the client. | P1    |
| `page.path`           | Must pass the router's path-safety rules (no `//`, no backslash, no `.`/`..` segments, no encoded slash or dot) and be at most 512 characters.                      | P1    |
| `block.id`            | Base64url slug, at most 64 characters; `block.selection` at most 500 characters, same character rules as `message`.                                                 | P2    |
| Whole body            | 8 KiB; unknown top-level fields rejected (`zod` strict object, the library the manifest already uses).                                                              | P1    |

### Server-side sanitisation before writing to Linear or GitHub

The handler composes the issue or comment body itself and never interpolates reader text into Markdown structure.

- Reader text (message and selection) is placed inside a fenced code block whose fence is one backtick longer than the longest backtick run in the text, so it renders verbatim and no Markdown, HTML, or autolink is interpreted.
- Before fencing, every `@` becomes the fullwidth `＠` (U+FF20), every `#` that precedes digits becomes the fullwidth `＃` (U+FF03), and `<` becomes `&lt;`, so a renderer that ignores the fence, or a copy-paste out of it, still cannot mention a person or reference an issue; fullwidth forms are visible, unlike zero-width characters, which the input rules strip.
  On GitHub, an `@mention` of an org member notifies them and `owner/repo#123` creates a backlink on the target; whether those are suppressed inside code fences is not something the documentation states, so the escaping is applied regardless.
- Secret-shaped strings are redacted to `[redacted: looks like a <kind> token]` and the submission is labelled `contains-secret`: GitHub `ghp_`/`github_pat_`, GitLab `glpat-`, AWS `AKIA…`, Slack `xox[abp]-`, OpenAI-style `sk-…`, JWTs (`eyJ…`), private-key PEM headers, and Coder session tokens (`^[A-Za-z0-9]{10}-[A-Za-z0-9]{22}$`).
- The title is fixed-format and built from server-validated fields only: `Feedback: /v2.36/admin/users/`, using the canonical version segment (`v<line>`, `@v<tag>`, or `@main`, from `versionSegment` in `packages/docs-manifest/src/version-segment.ts`).
- The page URL in the body is rebuilt from the validated version and path against the manifest's `betaBase` and `versionSegment`, never from the client.

### Content Security Policy implications

The public policy is `script-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`, shipped from `apps/docs/vercel.json` and the `SECURITY` map in `apps/router/lib/archive.ts`, and restated by coder.com for the `/beta-docs` path (`ARCHITECTURE.md`, "Content Security Policy for the public docs host"), which also widens `frame-ancestors` for coder.com's own embedders.
With `DOCS_ANALYTICS` on, `script-src` additionally names the consent manager, the tag manager, and the vendors its container injects (`docsContentSecurityPolicy` in `@coder/docs-config`); the widget needs none of them and works the same with the flag on or off.
The widget is a client component in `@coder/docs-ui` built into the static export, so its script is `'self'`; it uses `fetch` to a same-origin path, adds no inline style (repository rule, so `style-src` can be added later), and no external script or frame.
`form-action 'self'` is already satisfied and irrelevant to a `fetch` POST.
The `csp:check` scripts that enumerate inline and external scripts in the built pages stay green because nothing new is external.
BotID keeps this true by design (same-origin rewrites); Turnstile does not, which is why it is the last resort.

### Auth for the write path

| Option                                                         | Assessment                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub App, installation token minted per request              | Token lives 1 hour and can be narrowed at mint to one repository and `discussions: write` (or `issues: write`).  The private key that signs the JWT is the long-lived secret; keep it Production-only and rotate every 90 days, or on departure or suspicion. |
| GitHub App, cached installation token                          | Fumadocs caches the Octokit for the isolate's life; acceptable since the token expires anyway, and it saves a round trip per submission.                                                                                          |
| Linear personal API key                                        | Rejected on 2026-09-23.  Long-lived and bound to the person who issued it unless a paid service seat holds it; narrowest scope is Create issues and Create comments on chosen teams.                                               |
| Linear OAuth application, `client_credentials` (chosen)        | App actor token, 30 days, no refresh token, minted by the handler from the client id and secret and cached per isolate.  Scopes `read`, `issues:create`, `comments:create`; team access limited to `DOCFBK`.  The client secret is the long-lived secret: Production-only, rotated every 90 days or on departure or suspicion, which also revokes every outstanding token.  The rotation runbook goes in the router README. |
| Least privilege, both routes                                   | One credential, one purpose, one destination; no read scopes beyond the search needed to find the rollup issue.                                                                                                                |

### Logging and audit

The router today logs only fixed `docs-router:` error lines (manifest, archive, not-found page, and release-schedule failures) and never headers, environment, or bodies.
The feedback handler adds one structured line per request: timestamp, outcome (`accepted`, `rejected:<reason>`, `rate-limited`, `disabled`, `upstream-error`), version and path, `kind`, and the upstream issue or comment id on success.
It never logs the message, the email, the IP, or any header; the IP is already in Vercel's request logs under Vercel's retention, and the content is in Linear or GitHub, which keep their own audit trails.
Vercel runtime log retention on the current plan and whether a log drain exists are not verified in this document; the answer sets how long "who submitted what, when" can be reconstructed and is a question for the meeting.
Secret-shaped redactions are counted in the log line by kind, not quoted.

### Kill switch

The banner is the pattern: a `banner` item in the `docs-versions` Global Config store, validated by `bannerItemSchema` in `packages/docs-manifest/src/items.ts`, surfaced as the `banner` field of `/versions.json` by `assembleVersionsDocument`, read by the build's client component through `useVersionsDocument`, and hidden unless `enabled` is `true`.
Writing `{"banner": {"enabled": false, …}}` with `pnpm --filter @coder/docs-manifest manifest write --file …` takes effect within the router's 60-second cache window with no deploy.

Feedback gets a sibling item, key `feedback`:

```json
{
  "enabled": true,
  "muted": ["/v2.36/admin/users/"],
  "message": "Feedback is paused while we catch up."
}
```

- `enabled` gates both halves: the widget renders nothing when it is `false` or the document is missing (hidden is the only failure mode, as with the banner), and the handler returns `503` before reading the body, so a flood cannot be aimed at a disabled endpoint's upstream.
- `muted` lists validated page paths whose feedback is closed (a page under harassment) while the rest of the site keeps the widget; the widget shows "Feedback is closed for this page" and the handler rejects.
- `message`, optional, 1 to 200 characters, plain text, shown in place of the widget when disabled.
- `parseManifestItems` treats a malformed `feedback` item like a malformed `banner`: dropped, so `manifest.feedback` is `undefined` and the switch reads as off, which is the safe direction here.
- `/versions.json` gains a top-level `feedback` field (`null` when unwritten); `schemaVersion` stays 1 because the change is additive.

Turning the widget off everywhere is therefore the same one-command operation the banner already has, and it needs no engineer on call: the runbook line is written for whoever holds `VERCEL_TOKEN`.

## 5. Recommendation

Build (b): the router endpoint writing to the private `DOCFBK` Linear team as an OAuth application, with the rollup-issue-per-page shape, and keep (a) as the documented fallback if Security prefers GitHub's 1-hour tokens and secret scanning over Linear's 30-day app tokens.
Reject (c) for launch: it contradicts the minimal-third-parties rule and either breaks the CSP or moves the whole validation burden to a vendor whose spam controls we do not own.

Why Linear: it is where the team triages, its Slack integration is the inbox, the data stays workspace-internal (which shrinks both the injection blast radius and the harassment surface), and the narrowest credential is genuinely narrow.
Why not GitHub first: mentions and cross-references are live notification channels inside the organisation, the content would sit outside the team's tracker, and the only advantage that matters, short-lived tokens, is offset by the long-lived private key behind them, just as Linear's tokens rest on a long-lived client secret.

### Decisions since the first draft

Recorded on the build ticket on 2026-09-23, and reflected throughout this revision:

1. Destination: a sub-team of Documentation named Docs Feedback (`DOCFBK`), created 2026-09-23, rather than a project; it is set to private (decided 2026-10-08), so contact emails are visible only to its members.
1. Credential: a Linear OAuth application, not a personal API key on a service seat.
1. Reactions: Vercel's four faces, not two thumbs.
1. The "Edit this page" link ships separately, as section 1 already says.

Also since the first draft, the router lost its proxy and the bypass secret it carried; the endpoint's routing (section 3) and the rotation cadence ("Auth for the write path") are updated to match.

### Phased plan

| Phase                                   | Scope                                                                                                                                                                                                                                                                                                                    | Effort   |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 0. Review                               | This document; security sign-off on the P1 controls; Legal approval of the consent sentence; create the Linear OAuth app and confirm its team access.                                                                                                                                                                     | 1 week of calendar, hours of work |
| 1. Launch                               | `feedback` manifest item, schema, `/versions.json` field, and CLI write validation; `FeedbackRow` client component in `@coder/docs-ui` with the page-actions button; route handler with validation, sanitisation, rate limits, honeypot, logging; `"feedback"` in `routerOwnRoute` and its dispatch ahead of the catch-all's method check; Linear OAuth app with `client_credentials`, team access limited to `DOCFBK`, Slack channel; WAF rule on coder.com; unit tests for every validator and the renderer's no-inline-style rule; smoke test through the coder.com rewrite. | 6 to 8 engineering days |
| 2. Passages                             | `remark-block-id` in `@coder/docs-transforms` after the sanitizer with a test that ids survive it; `FeedbackText` port with the highlight guard and the pointer gate; `block` fields in the handler; `#<blockId>` links in Linear.                                                                                        | 4 to 5 days |
| 3. Hardening on evidence                | Proof-of-interaction token; per-IP dedup; BotID Basic if spam appears; retention script that strips emails after 90 days; `muted` pages if harassment appears.                                                                                                | 3 to 5 days, as needed |

### Questions to settle with Security in the meeting

1. Is a Linear OAuth application acceptable for launch: a long-lived client secret in the router's Production environment, minting 30-day app tokens with `read`, `issues:create`, and `comments:create`, limited to the private `DOCFBK` team, or is the GitHub App route (1-hour tokens, long-lived private key) preferred?
2. Which Vercel project should carry the WAF rate-limit rule, and who administers coder.com's Firewall: does the router see the reader's IP after coder.com's rewrite, or coder.com's egress?
3. Is the P1 bot layer (honeypot, timing, edge and in-function rate limits, global ceiling, kill switch) enough to go public, or is BotID Basic required at launch?
4. What is the runtime log retention on the router project and is a log drain wanted for this endpoint's outcome lines?
5. Does Coder's agreement with Linear (or GitHub) cover reader emails as personal data, and does the privacy notice need a change before launch?
6. Is 90 days the right retention for contact emails, and who owns the deletion runbook?
7. Should Security review the handler's validator and sanitiser as code before public exposure, as DOCS-928 already assumes for the AI endpoint that will share this home?

## 6. Open questions and references

### Open questions

- Reader IP visibility at the router after coder.com's rewrite: not verified; determines where per-IP limits can live.
- Whether GitHub suppresses `@mention` notifications and `#123` backlinks for text inside fenced code blocks: not verified; the design escapes regardless.
- Whether Linear treats a plain `@name` in an API-created description as a mention: not verified; escaped regardless.
- Whether `rehypeSanitizeCoderDocs`'s `user-content-` id prefixing leaves `remark-block-id`'s mdast-assigned ids alone: expected, needs a test before Phase 2.
- Vercel plan tier for the router and coder.com projects, which sets WAF rule counts and BotID Deep Analysis pricing; the rate-limit page lists Pro at 40 rules per project and IP or JA4 keys.
- Vercel runtime log retention and log drains on the router project.
- Whether the OAuth app's team access can be limited to `DOCFBK` alone in our workspace, as Linear's documentation says the app details page allows: to be confirmed when the app is created, before the secret goes into Vercel.
- Linear's rate limit for OAuth app tokens, as opposed to API keys: not verified; the global ceiling is set well below the API key figure either way.

### References read for this document

Repository (worktree at `origin/main`, 2026-09-22):

- First draft: `apps/router/proxy.ts` (since removed), `apps/router/app/versions.json/route.ts`, `apps/router/lib/versions-handler.ts`, `apps/router/lib/manifest.ts`, `apps/router/lib/rewrite.ts`, `apps/router/lib/archive.ts` (the `SECURITY` map), `apps/router/next.config.ts`, `apps/router/vercel.json`, `apps/router/package.json`, `apps/router/README.md`.
- Revision (`origin/main`, 2026-10-08): `apps/router/app/[[...path]]/route.ts`, `apps/router/app/releases.json/route.ts`, `apps/router/lib/archive-handler.ts`, `apps/router/lib/paths.ts` (`routerOwnRoute`), `apps/router/README.md`, `packages/docs-config/src/analytics.ts`, `packages/docs-manifest/src/version-segment.ts`, and `docs/superpowers/specs/2026-09-30-version-url-scheme-design.md`.
- `packages/docs-manifest/src/items.ts` (`bannerItemSchema`, `parseManifestItems`), `packages/docs-manifest/src/versions-document.ts` (`assembleVersionsDocument`), `packages/docs-manifest/src/write.ts`.
- `packages/docs-ui/src/versions-document-client.ts`, `packages/docs-ui/src/beta-banner.tsx` (`shouldShowBetaBanner`).
- `packages/docs-next/src/page-actions.tsx`, `packages/docs-next/src/page.tsx`, `packages/docs-next/src/types.ts` (`source_url`).
- `apps/docs/vercel.json` (the CSP), `apps/docs/README.md` (cutover steps 4 and 5), `ARCHITECTURE.md` ("Content Security Policy for the public docs host"), `packages/docs-transforms/README.md` ("Security: the corpus is untrusted").
- `docs/superpowers/specs/2026-09-15-beta-docs-banner-design.md`, `docs/superpowers/specs/2026-09-03-per-version-publishing-platform-design.md` ("Security summary").

Linear:

- DOCS-956, "Beta docs: 'Edit this page' and page-level feedback into a dedicated docs-feedback Linear project", `https://linear.app/codercom/issue/DOCS-956`.
- DOCS-928, "Docs site: version-scoped AI chat (post-GA)", `https://linear.app/codercom/issue/DOCS-928`, for the shared abuse-control and kill-switch pattern.

Fumadocs (`fuma-nama/fumadocs`, branch `dev`, read through the GitHub API on 2026-09-22):

- `apps/docs/components/feedback/client.tsx`, `apps/docs/components/feedback/schema.ts`, `apps/docs/lib/github.ts`.
- `packages/core/src/mdx-plugins/remark-block-id.ts`, `packages/core/src/mdx-plugins/remark-feedback-block.ts`.
- `packages/cli/src/features/feedback.ts` (the note that static exports have no server actions and must post to their own API).
- `https://fumadocs.dev/docs/integrations/feedback`.

Vercel:

- `https://vercel.com/docs/getting-started-with-vercel` (rendered HTML inspected for the "Was this helpful?" widget) and `https://vercel.com/geist/feedback`.
- `https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting`, `https://vercel.com/docs/vercel-firewall/vercel-waf/custom-rules`, `https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting-sdk`.
- `https://vercel.com/docs/botid`, `https://vercel.com/docs/botid/get-started`.

GitHub, Linear, Cloudflare documentation:

- `https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app`.
- `https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax` (mentions), `https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/autolinked-references-and-urls`.
- `https://linear.app/docs/api-and-webhooks` (API key permissions and team restriction), `https://linear.app/developers/graphql` (authentication), `https://linear.app/developers/rate-limiting`.
- `https://linear.app/developers/oauth-2-0-authentication` (the `client_credentials` grant, app actor tokens, team access, and secret rotation), read 2026-10-08.
- `https://developers.cloudflare.com/turnstile/reference/content-security-policy/`, `https://developers.cloudflare.com/turnstile/get-started/`.
