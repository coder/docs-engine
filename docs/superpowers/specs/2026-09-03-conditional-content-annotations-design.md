# Conditional content as annotation: Premium labels, Experimental labels, and the per-version experiments list

Status: design, awaiting Nick's review.
Supersedes the gating semantics of the conditional-content decision recorded in `ARCHITECTURE.md` ("Context delivery" and "Authoring convention"); the authoring markup is unchanged.

## Decision

Every documentation surface shows every feature's documentation.
Premium content is public documentation of paid features, and experimental content is public documentation of features that are off by default.
What varies by surface is the framing around a block, not whether the block exists.

- A `data-cond="premium"` block always renders.
  When the render context is not a premium license, the block carries a Premium label and a short callout pointing at licensing.
  When the context is a premium license, the label and callout are omitted and the block renders plainly.
- A `data-feature="<flag>"` block renders with an Experimental label that names the flag and links to the feature-stages page, on every surface where it renders.
  Where a live deployment context exists (in-product docs), a block whose flag the deployment has not enabled renders nothing; that is the only place documentation is hidden.
  The public site and the offline export have no live context and render every experimental block, labelled.
- `data-var` substitution is unchanged.

The previous contract ("gated content renders nothing until the context grants it", "hidden rather than leaked") is withdrawn for `data-cond` and narrowed to the in-product surface for `data-feature`.

## Why

Nick, 2026-09-03: every docs surface should show premium docs everywhere, with clear labels and callouts for OSS readers on the public site, the offline docs, and the in-product docs; verified premium customers see the docs without the labels; the only content that may be hidden in-product is an experimental feature whose flag is not enabled, and public and offline docs show those too, labelled Experimental.

Two consequences follow.

1. The audit finding that "gated premium content ships in every page's payload" is not a defect: shipping it is the intent.
2. A reader needs to know which experiments exist for the version they run and how to turn one on, so the docs carry an accurate, generated, per-version list, and the in-product hiding is explained rather than silent.

## Render context per surface

`DocsRenderContext` keeps its shape: `license`, `features`, `vars`.
What changes is who supplies it and what the compile step does with it.

| Surface | Context source | Compile-time behaviour |
| --- | --- | --- |
| Public site (`apps/docs`) | A static constant: `license: "oss"`, `features: "all"`, `vars: {}` | Annotations are resolved at compile time: Premium blocks are wrapped with the OSS-facing label and callout, Experimental blocks with the Experimental label; no `Gate` component and no runtime context are emitted |
| Offline export (`apps/offlinedocs`) | The same static constant | Same as the public site |
| In-product docs (dashboard embed) | Fetched at view time from coderd's own authenticated APIs: the entitlements API for the license tier and the experiments API for enabled flags | Blocks compile to runtime components; Premium renders plainly for a premium license and labelled otherwise; Experimental renders labelled when the flag is enabled and renders nothing when it is not |

`features: "all"` is a new value meaning "render every experimental block, labelled"; it is only valid for a static context and is rejected by the parser for a fetched one.
The fail-closed constant is kept for the in-product provider's unresolved state only: until the fetched context validates, Premium blocks render labelled and Experimental blocks render nothing, so an OSS reader never sees a premium block un-labelled and never sees an experiment the deployment might not have.

### No spoofing of the premium surface

The in-product context comes only from coderd's server-authoritative APIs, read through the dashboard's existing authenticated session.
The docs embed exposes no query parameter, cookie, local-storage key, or prop that overrides the license tier or the enabled flags, and the static apps have no context input at all.
Removing the Premium labels therefore requires a deployment whose license coderd reports as premium, which is the same check the product itself enforces; the docs cannot be made to look like the premium experience without the license key.
The engine validates and freezes a fetched context on arrival, as today, and a malformed payload falls back to the unresolved state above.

## Authoring and compile

The corpus markup does not change: `<div data-cond="premium">`, `<div data-feature="<flag>">`, `<span data-var="name"></span>`.
The remark plugin that recognises these markers today keeps its grammar and its close-detection walk, and gains a static render context option.

- With a static context, the plugin emits the resolved framing directly: a `PremiumNote` wrapper for a `data-cond` block (or the bare children when the static license is premium), an `ExperimentalNote` wrapper for a `data-feature` block, and literal text or nothing for a `data-var`.
- Without a context (the in-product build), the plugin emits the runtime components as today; `Gate` is replaced by `Premium` and `Experimental` components that read the context and apply the rules in the table above.

`PremiumNote` and `ExperimentalNote` live in `@coder/docs-ui` beside the existing gate components and use the theme's existing callout styling.
The Premium callout text and its link target are engine constants, not corpus content, so they can change without touching coder/coder.
The Experimental label shows the flag's display name and its identifier, and links to the feature-stages page of the version being read.

### Per-page callout text

The Premium callout defaults to an engine constant ("Premium feature. Requires a Coder Premium license.", linking to the licensing page of the version being read), so a page needs nothing to get a correct callout.
A page can replace that text with its own through a frontmatter key, following the corpus's existing snake_case frontmatter (`title`, `markdown_url`):

```yaml
---
title: Workspace proxies
premium_callout: |
  Workspace proxies need a **Premium** license.
  See [pricing](https://coder.com/pricing) or ask your account team about a trial.
---
```

The value is Markdown, and because Markdown admits inline HTML it may be HTML too.
It is compiled by the same pipeline as the page body (remark, `rehype-raw`, the sanitizer), so it can carry links, emphasis, and inline HTML, and it can carry nothing the body could not.
The key applies to every Premium block on that page; there is no per-block override, since a page documents one feature and one callout per page is the requested granularity.
The sync validates the key (a non-empty string, at most 1,000 characters) and reports a malformed value as a frontmatter issue with the file named, the same way it reports invalid YAML today.
The static compile inlines the compiled callout into each `PremiumNote`; the in-product `Premium` component receives it as a prop from the page's frontmatter.

The theme's `[data-cond],[data-feature] { display: none }` backstop stays: it only ever matches a marker the pipeline did not rewrite, and the sync still fails the build on such markers for the latest version.

## The experiments list

### Source of truth

`ExperimentsKnown` in `codersdk/deployment.go` is the complete list of experiments a coder/coder ref knows about; `ExperimentsSafe` is the subset that `--experiments=*` enables.
Today the feature-stages page lists only `ExperimentsSafe`, which is empty, so it says no experimental features exist while fourteen are defined.
The list the docs need is `ExperimentsKnown`, with each entry marked as opt-in through `*` or requiring an explicit name.

### Generated artifacts in coder/coder

The existing release script `scripts/release/docs_update_feature_stages.sh` is extended (or replaced by a small Go generator beside `clidocgen`) to emit two artifacts from the same parse of codersdk:

1. The Markdown table in `docs/install/releases/feature-stages.md`, listing every known experiment with its display name, identifier, description, and whether `--experiments=*` enables it.
2. `docs/experiments.json`: `{ "schemaVersion": 1, "experiments": [{ "id": "mcp-server-http", "displayName": "MCP Server HTTP", "description": "…", "safe": false }] }`, sorted by id.

Both are `make gen` targets next to the existing `docs/install/releases/feature-stages.md` target.
coder/coder's CI already runs `make -B gen` and fails on any unstaged change, so a pull request that adds, renames, or removes an experiment without regenerating both files fails CI.
Nobody edits either file by hand, and each ref of coder/coder carries the list that matches its code.

### How the engine uses it

- The sync reads `docs/experiments.json` from the version being built and validates every `data-feature` flag name against it, the way it validates `data-cond` tiers today; an unknown flag is a build failure naming the file and line.
  A ref with no `experiments.json` (every version before this lands) is synced with a warning and no flag validation, so historical versions keep building.
- The compile step reads the same file to render the display name in the Experimental label.
- The in-product provider maps the deployment's enabled experiments onto the flags the page uses; a flag that is enabled but absent from the version's list is treated as enabled (the running deployment is authoritative for its own flags).

## Documentation deliverables in coder/coder

- `docs/install/releases/feature-stages.md` gains the generated table of all known experiments and a section that explains: how to enable experiments (`coder server --experiments=<id>[,<id>]`, `--experiments=*` for the opt-in set, and `CODER_EXPERIMENTS`); that in-product documentation for an experiment appears only when the deployment has that flag enabled; and that coder.com and the offline documentation show every experiment with an Experimental label.
- Each version's docs carry its own list because the corpus is per ref; nothing is maintained centrally.

## Migration and compatibility

- The corpus needs no changes; every existing marker keeps its meaning at the author's level ("this block is about a premium feature", "this block is about experiment X").
- Public readers see one change: premium blocks that the fail-closed context hid until now become visible with a Premium label.
- The `Gate` component name disappears from the engine's public surface; nothing outside the engine imports it.
- The search index built from the static surfaces includes premium and experimental text, which is correct for readers of those surfaces; the in-product index keeps excluding the runtime-gated experimental blocks.

## Tickets

- The audit-II finding that gated premium content ships in every page's payload closes as not a defect under this contract, with a link to this spec.
- The audit-I finding that unknown gating tags fail open is resolved by the flag validation against `experiments.json`.
- The conditional-content and context-delivery decisions keep their markup and delivery choices; their gating wording is superseded here, and the `ARCHITECTURE.md` sections are rewritten to match.
- Page-level Premium and Beta badges from `docs/manifest.json` `state` values are related but separate work and stay out of scope.
- The coder/coder half (generator, `experiments.json`, feature-stages text) is filed as a coder/coder change and lands before the engine's flag validation is turned on.

## Testing

- Plugin: static-context tests for Premium (oss → labelled wrapper, premium → bare children), Experimental (labelled wrapper with display name), vars, and the no-context path emitting runtime components; malformed-marker behaviour unchanged.
- Components: `Premium` and `Experimental` runtime rules against a fetched context, including the unresolved state (Premium labelled, Experimental hidden) and a rejected `features: "all"` in a fetched context.
- Sync: an unknown `data-feature` flag fails with file and line when `experiments.json` is present; a ref without the file warns and builds.
- Pipeline: compiling the fixture page with the static context yields the premium sentence wrapped in the Premium label and no `Gate` in the output.
- Apps: the stitch-parity e2e asserts the fixture's premium sentence is present under `out/` and that no `data-cond` or `data-feature` attribute survives in any exported page.
- coder/coder: `make gen` regenerates both artifacts deterministically; the CI unstaged check covers them.

## Sequencing

1. Spec review (this document).
2. coder/coder: generator, `docs/experiments.json`, feature-stages content.
3. docs-engine: static-context resolution, `PremiumNote`/`ExperimentalNote`, runtime `Premium`/`Experimental`, per-surface contexts, ARCHITECTURE.md and comment rewrites.
4. docs-engine: flag validation in the sync, enabled once `experiments.json` exists on `main` of coder/coder.

## Decisions taken with Nick (2026-09-03)

- Premium callout default copy: "Premium feature. Requires a Coder Premium license.", linking to the licensing page in the same version's docs; pages override it with `premium_callout` frontmatter.
- The feature-stages page documents `--experiments=*` as the way to enable the opt-in set even while that set is empty; this is a coder/coder docs change independent of the engine and is ticketed separately.
