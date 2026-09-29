# Release promotion: derive the docs versions from Coder's releases

## Goal

On the day a Coder release goes GA, the beta docs move to it without anyone editing `apps/docs/lib/versions.ts`.
New patch tags, new release lines, and channel labels update on their own.
The one change that moves the site root to a new version waits for a single approval click.

## Background

Publishing already runs without human steps for content.
`reconcile-versions.yml` runs hourly, compares coder/coder's branches and tags (`git ls-remote`) with the Blob manifest, and dispatches `publish-version.yml` for anything new or changed.

Two things are still manual, and both live in the hard-coded list in `apps/docs/lib/versions.ts`:

1. Which line is `latest`, served at the `/beta-docs/` root.
2. Each line's channel (`mainline`, `stable`, `security`, `esr`) and its current patch `ref`.

So when a new minor goes GA, the root keeps serving the old one until someone opens and merges a PR.

## Sources of release data

The docs and the download page (DOCS-969) should read the same release data.

- **v1 (this design):** coder/coder's GitHub tags and releases, read through the GitHub API.
- **v2 (later):** the internal release manifest in `coder-internal/release-manifest`, which the download page will also read.
  Its channel file uses the same four channel ids and meanings: `mainline` is the newest release, `stable` is N-1, `security` is N-2, and `esr` is the current Extended Support Release.

Both versions produce the same output shape, so moving from v1 to v2 replaces one module and touches nothing downstream.

## Design

### 1. A release source

A module in `apps/docs/lib` defines the shape both sources produce:

```ts
type ReleaseLine = {
  id: string;                 // "2.38"
  latestTag: string;          // "v2.38.1"
  channel?: "mainline" | "stable" | "security" | "esr";
};
type ReleaseSource = () => Promise<{ lines: ReleaseLine[]; sourceRef: string }>;
```

`sourceRef` identifies the data a publish used, so any build can be reproduced exactly: the newest release id for v1, and the manifest commit SHA for v2.

The v1 source, `githubReleaseSource`, works like this:

- It lists coder/coder's releases and tags with the GitHub API, using the workflow's `GITHUB_TOKEN` for rate limits (coder/coder is public).
- It keeps only tags that match `^v(\d+)\.(\d+)\.(\d+)$` and releases that are published and not pre-releases.
- It groups tags by minor line, and keeps a line only if `release/X.Y` exists.
- It assigns channels by the rotation rule: the newest GA minor is `mainline`, the next is `stable`, the next is `security`.
- ESR lines can't be derived from GitHub, so they come from a short list in the repo, `ESR_LINES` (today `2.34` and `2.29`).
  That list changes about twice a year, by hand, and goes away with v2.
- It fails closed: a response that can't be parsed, a tag that doesn't match the regex, a skipped minor, or a GA release with no `release/X.Y` branch stops the run with an error instead of producing a partial list.

### 2. Versions derived, not hand-written

`realVersions` in `apps/docs/lib/versions.ts` becomes the output of a pure function, `versionsFromReleases(lines, esrLines)`, over the release source.
The fixture-corpus list used by previews and tests stays in the repo.

`publish:plan` and `reconcile` call the source once per run and record `sourceRef` in each publish's manifest entry.

### 3. What happens for each kind of change

| Change | Example | What happens | Approval |
| --- | --- | --- | --- |
| New patch tag | `v2.37.1` | Published; the line's current `ref` updates | None |
| New release line | `release/2.38` | Published under `@2.38` | None |
| Channel labels shift | 2.36 becomes security | `versions.json` republished | None |
| The root moves | 2.38 becomes mainline | Readiness check, then one approval, then republish | One click |

### 4. The root move

When the derived `mainline` differs from the manifest's current `mainline`, the reconcile run does not dispatch the root change directly.
It dispatches a `promote-mainline` job that:

1. Checks readiness: the new line's archive is already published under `@X.Y` and answers through the router.
   If it isn't ready yet, the job ends without promoting, and the next run tries again.
2. Waits on the GitHub environment `docs-release`, with Nick as its required reviewer.
   The approval click in the Actions run is the only human step.
3. Republishes the new mainline at the root and the old one under `@X.Y`, `main` first, and updates `versions.json`.
4. Runs a smoke check: `/beta-docs/` serves the new version, `/beta-docs/@<old>/` serves the old one, and `versions.json` names the new mainline.
   A failure opens an issue.

Nothing here opens a pull request, so nothing needs to bypass the branch ruleset's code-owner review.

### 5. Triggers

- **Hourly:** the existing `reconcile-versions` schedule reads the release source every run, so a missed event is caught within an hour.
- **On release or tag:** a new workflow in coder/coder, `docs-release-dispatch.yml`, runs on `release: [published]` and on tag pushes matching `v*`.
  Because GitHub's tag filters are globs, a step checks the tag against `^v(\d+)\.(\d+)\.(\d+)$` and exits cleanly when it doesn't match.
  It then starts `reconcile-versions` in docs-engine with the tag, so a release publishes within minutes.

## Admin and security requirements

- A GitHub App installed on coder/docs-engine only, with `actions:write`, so the coder/coder workflow can start `reconcile-versions`.
  It mints a short-lived token per run.
  This needs Security sign-off (Lisa or JD) and Ben to install it, and it answers the same trust question as DOCS-515.
- The `docs-release` environment on docs-engine, with Nick as the required reviewer.
- No new origins for the public site, and no change to its Content Security Policy.

## Testing

- Unit tests for `githubReleaseSource` against recorded API responses, and for `versionsFromReleases`: a normal GA, a patch-only change, a pre-release (ignored), a tag that doesn't match the regex (ignored), a skipped minor and a missing `release/X.Y` (both refused), and ESR lines left alone.
- A test that the derived list for today's coder/coder releases equals today's hand-written list, so switching over changes nothing.
- A dry-run input on `reconcile-versions` and `promote-mainline` that prints what would be published and whether the root would move, for rehearsing before the next GA.

## Out of scope

- The v2 manifest source, which follows once `coder-internal/release-manifest` is ready and its read access is sorted out.
- Changing which lines are ESR, which stays a one-line edit to `ESR_LINES` in v1.
- The classic docs, coder.com, and the offline docs artifact (DOCS-699).
