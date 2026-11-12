# @coder/dist-release

This private app packs the `@coder/*` engine packages for the public release repository, `coder/docs-engine-dist`.
It checks each tarball, assembles the release assets, and holds the settings that name the dist repository, the published package list, the asset names and the license.
The license is Coder's proprietary license agreement as Legal approved it: its text is `dist-repo/LICENSE`, byte for byte the `LICENSE` in `coder/docs-engine-dist`, and each release manifest says `SEE LICENSE IN LICENSE`.
The release step still refuses to run if either is unset.

## Usage

`node apps/dist-release/src/cli.mjs build --tag v0.0.0 --out dist-out` builds a dry run: it packs every published package and the kit into `dist-out` and writes `SHA256SUMS`.
`dist-out` must be empty or missing, and `SHA256SUMS` lists exactly the expected assets for the tag.
A dry run stamps every manifest `UNLICENSED` and replaces each `LICENSE` with a notice that the build is not a release.
`--release` does the same but stamps the configured license id into each manifest and writes the configured license text as each `LICENSE`.

The build deletes each published package's `dist/` in this checkout and rebuilds it without source maps or comments, so a tarball holds only what that build produced; rebuild with maps afterwards if you need them, and don't run it under `pnpm dev`.
The tests never touch `packages/*/dist`: they pack throwaway workspaces under the system temporary directory.
Each package tarball is repacked with `pnpm pack`, which fixes owners, timestamps and entry order, and the dependency fields are sorted, so rebuilding the same tag with the same Node, pnpm and gzip reproduces its hash in `SHA256SUMS`.
Bytes such as gzip's OS field differ between toolchains, so the release workflow's runner is the only builder whose hashes count.
The kit tarball is still written by the system `tar`, so its hash can differ between builds.

Each package tarball may hold only `package.json`, `README.md`, `LICENSE` and the paths that `PACKAGE_ALLOW` in `src/config.mjs` names for that package, whatever the package's own `files` field says.
TypeScript source files other than declarations fail the pack wherever they are, as do `.map` files, `sourceMappingURL` comments, and entries that are not regular files or directories.
Any comment left in a shipped `.js`, `.mjs`, `.cjs` or `.d.ts` file fails the pack too; the files are parsed, so `//` inside a string is not a comment.
Each finished tarball is unpacked and scanned with [gitleaks](https://github.com/gitleaks/gitleaks) 8.19 or later (CI pins 8.30.1), and any finding fails the pack; findings name the rule, file and line, never the matched text.
A missing `gitleaks` on `PATH` fails the pack too.
For a local dry run only, `--allow-missing-gitleaks` skips the scan instead and prints `secret scan skipped`; it is refused with `--release` or when `CI` is set.
The scan uses gitleaks' built-in rules through an explicit config and ignore path, so `GITLEAKS_CONFIG`, `GITLEAKS_CONFIG_TOML` and a `.gitleaksignore` in the working directory don't change it, and a `.gitleaksignore` in the scanned directory fails it.
Inline `gitleaks:allow` markers are ignored, and an exit status other than 0 or gitleaks' leak status fails the pack with gitleaks' own error.
The built-in config skips image, font and archive extensions, including `.svg`, so a secret in a shipped `.svg` (such as `docs-theme`'s `assets/favicons/*.svg`) is not found; dropping that path allowlist would mean vendoring the whole default config.
The package READMEs ship as written, because they are written for consumers.
The tarball's own `package.json` is read back and must be private, with this release's version and license, every `@coder` dependency a published package pinned to this release's URL, and every other dependency a plain registry range or tag.
A `workspace:`, `catalog:`, `file:`, `link:` or `npm:` specifier, a git or GitHub spec, a URL, a path (including one that starts with `.`) or a `.tgz`, `.tar` or `.tar.gz` file fails the pack.

## Dist repository files

`dist-repo/` holds the files that live in `coder/docs-engine-dist` itself: `README.md`, `CODEOWNERS` and `LICENSE`.
When Legal changes the license, change it in both repositories in the same release, so `dist-repo/LICENSE` and the dist repository's `LICENSE` stay identical.
This repository's own root `LICENSE` is the same agreement, and `src/config.test.mjs` fails if it differs from `dist-repo/LICENSE`.
Agents don't push to that repository, so these are copied there in a pull request (step 6 below).

## Release runbook

The release workflow is `.github/workflows/release-dist.yml`.
It runs when a `vMAJOR.MINOR.PATCH` tag on `main` is pushed.
Its build job has no secrets, and its publish job runs in the `docs-dist` environment.

### Already done

On `coder/docs-engine-dist`:

- The repository exists and is public.
- Issues, wiki, projects, discussions and Actions are off.
- Immutable releases are on.
- The **Tag immutability** ruleset forbids moving or deleting tags, with no bypass.
- The **main** ruleset requires a pull request with 1 approval and code-owner review; Nick and Ben can bypass through a pull request only.

### Before the first release

**`PUBLISHING_APP_ID` is a placeholder.**
Replace it with the publishing app's numeric App ID in every command that contains it: step 2 (the ruleset body) and step 4 (`gh variable set`).
Every command that returns JSON writes it to a file, because the terminal pages output through less.
Run `mkdir -p ~/docs-dist-setup` first.
Step 1 needs an org owner or GitHub App manager.

1. Create two GitHub Apps in the `coder` organization (Settings, Developer settings, GitHub Apps), and generate a private key for each.
   - The publishing app has Contents read and write, and is installed only on `coder/docs-engine-dist`.
   - The verifying app has read-only access, and is installed only on `coder/docs-engine`.

   Note the publishing app's numeric App ID from its settings page.
2. Add the **Tag creation** ruleset, with the publishing app as the only bypass actor, so only the release workflow can create tags.
   Replace `PUBLISHING_APP_ID` with the App ID from step 1.

   ```sh
   cat > ~/docs-dist-setup/tag-creation-body.json <<'JSON'
   {
     "name": "Tag creation",
     "target": "tag",
     "enforcement": "active",
     "conditions": { "ref_name": { "include": ["~ALL"], "exclude": [] } },
     "rules": [{ "type": "creation" }],
     "bypass_actors": [
       { "actor_id": PUBLISHING_APP_ID, "actor_type": "Integration", "bypass_mode": "always" }
     ]
   }
   JSON
   gh api -X POST repos/coder/docs-engine-dist/rulesets --input ~/docs-dist-setup/tag-creation-body.json > ~/docs-dist-setup/tag-creation.json
   ```

3. Turn on secret scanning and push protection on `coder/docs-engine-dist`.

   ```sh
   gh api -X PATCH repos/coder/docs-engine-dist \
     -f 'security_and_analysis[secret_scanning][status]=enabled' \
     -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled' \
     > ~/docs-dist-setup/secret-scanning.json
   ```

4. Create the `docs-dist` environment on `coder/docs-engine`, limited to `v*` tags, with Nick as a required reviewer, holding the publishing app's id and private key.
   Run the two `gh api` commands together: between them the environment allows no deployments.

   ```sh
   nick_id=$(gh api users/nickvigilante --jq .id)
   gh api -X PUT repos/coder/docs-engine/environments/docs-dist \
     --input - > ~/docs-dist-setup/environment.json <<JSON
   {
     "reviewers": [{ "type": "User", "id": $nick_id }],
     "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true }
   }
   JSON
   gh api -X POST repos/coder/docs-engine/environments/docs-dist/deployment-branch-policies \
     -f name='v*' -f type=tag > ~/docs-dist-setup/environment-tag-policy.json
   gh variable set DIST_APP_ID --env docs-dist --repo coder/docs-engine --body PUBLISHING_APP_ID
   gh secret set DIST_APP_PRIVATE_KEY --env docs-dist --repo coder/docs-engine < /path/to/publishing-app.private-key.pem
   ```

   The workflow reads them as `vars.DIST_APP_ID` and `secrets.DIST_APP_PRIVATE_KEY`.
   Delete the downloaded `.pem` once the secret is set.
5. The license is set: `LICENSE` in `apps/dist-release/src/config.mjs` reads `dist-repo/LICENSE`, the agreement Legal approved, and stamps `SEE LICENSE IN LICENSE` into each manifest.
   The release build fails if any tarball's `LICENSE` differs from that text.
6. Merge the dist repository files into `coder/docs-engine-dist` in a pull request: `dist-repo/README.md`, `dist-repo/CODEOWNERS` and `dist-repo/LICENSE`.
   `LICENSE` is already there and identical.
7. Protect the `v*` tags on `coder/docs-engine`.
   The workflow runs from the tagged commit, so its own check that the tag is on `main` only guards against mistakes.
   The real boundary is these settings: the `docs-dist` environment from step 4 (only `v*` tags, with Nick as a required reviewer), and two tag rulesets that let only Nick and Ben create `v*` tags and let nobody move or delete them.
   Nick and Ben are bypass actors on the creation ruleset only, because a bypass actor skips every rule in its own ruleset.
   The immutability ruleset has no bypass actors, so nobody can move or delete a release tag.

   ```sh
   cat > ~/docs-dist-setup/release-tag-creation-body.json <<'JSON'
   {
     "name": "Release tag creation",
     "target": "tag",
     "enforcement": "active",
     "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
     "rules": [{ "type": "creation" }],
     "bypass_actors": [
       { "actor_id": 13631471, "actor_type": "User", "bypass_mode": "always" },
       { "actor_id": 22407953, "actor_type": "User", "bypass_mode": "always" }
     ]
   }
   JSON
   gh api -X POST repos/coder/docs-engine/rulesets --input ~/docs-dist-setup/release-tag-creation-body.json > ~/docs-dist-setup/release-tag-creation.json
   cat > ~/docs-dist-setup/release-tag-immutability-body.json <<'JSON'
   {
     "name": "Release tag immutability",
     "target": "tag",
     "enforcement": "active",
     "conditions": { "ref_name": { "include": ["refs/tags/v*"], "exclude": [] } },
     "rules": [{ "type": "update" }, { "type": "deletion" }, { "type": "non_fast_forward" }],
     "bypass_actors": []
   }
   JSON
   gh api -X POST repos/coder/docs-engine/rulesets --input ~/docs-dist-setup/release-tag-immutability-body.json > ~/docs-dist-setup/release-tag-immutability.json
   ```
8. Push the tag, once the workflow, the license setting and the steps above are all on `main`.

   ```sh
   git fetch origin main
   git tag v0.1.0 origin/main && git push origin v0.1.0
   ```

   Never reuse a tag.
   If a release fails after the tag exists, fix forward and publish the next version.
   If `gh release create` fails partway, it leaves a draft release on `coder/docs-engine-dist`; a repository admin deletes that draft before the workflow is re-run.

### Check a release

After the workflow finishes, check the release from a machine with no GitHub credentials.
Use a scratch directory, and a `coder/coder` checkout for the docs.
The kit needs a POSIX shell and pnpm 10.33.2.
Newer pnpm switches to 10.33.2 automatically through the kit's `packageManager` field, or enable it with `corepack enable`.
On macOS, use `shasum -a 256 -c SHA256SUMS --ignore-missing` in place of `sha256sum`.

```sh
base=https://github.com/coder/docs-engine-dist/releases/download/v0.1.0
for f in SHA256SUMS coder-docs-builder-0.1.0.tgz coder-docs-config-0.1.0.tgz; do
  curl -fsSLO "$base/$f"
done
sha256sum -c SHA256SUMS --ignore-missing
tar -xzf coder-docs-builder-0.1.0.tgz && cd coder-docs-builder
pnpm install --frozen-lockfile
DOCS_ROOT=<coder/coder>/docs DOCS_VERSION=v2.37.3 pnpm build
```

Then, from a machine with docs-engine access, verify the attestation:

```sh
gh attestation verify coder-docs-builder-0.1.0.tgz --repo coder/docs-engine
```

### A bad release

Follow the dist repository's README: supersede a vulnerable release with a fixed one and a GitHub Security Advisory.
For something that must not be downloadable, rotate any secret first, then a repository admin deletes the release.
The workflow never deletes or edits a release.
