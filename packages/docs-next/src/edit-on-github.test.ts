import assert from "node:assert/strict";
import test from "node:test";
import { editOnGithubFrom } from "./edit-on-github.js";

const blob = (ref: string, path: string) => `https://github.com/coder/coder/blob/${ref}/${path}`;

test("a branch ref splits into owner, repo, sha and path", () => {
  assert.deepEqual(
    editOnGithubFrom({
      source_url: blob("main", "docs/admin/users.md"),
      source_path: "docs/admin/users.md",
    }),
    { owner: "coder", repo: "coder", sha: "main", path: "docs/admin/users.md" },
  );
});

test("a release tag repoints sha at the development branch, so the link stays editable", () => {
  assert.deepEqual(
    editOnGithubFrom({
      source_url: blob("v1.2.3", "docs/admin/users.md"),
      source_path: "docs/admin/users.md",
    }),
    { owner: "coder", repo: "coder", sha: "main", path: "docs/admin/users.md" },
  );
});

test("a commit sha repoints sha at the development branch, so the link stays editable", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(
    editOnGithubFrom({
      source_url: `https://github.com/coder/code-server/blob/${commit}/docs/install.md`,
      source_path: "docs/install.md",
    }),
    { owner: "coder", repo: "code-server", sha: "main", path: "docs/install.md" },
  );
});

test("a ref holding slashes stays whole, split at the recorded path", () => {
  assert.deepEqual(
    editOnGithubFrom({
      source_url: blob("release/2.36", "docs/admin/users.md"),
      source_path: "docs/admin/users.md",
    }),
    { owner: "coder", repo: "coder", sha: "release/2.36", path: "docs/admin/users.md" },
  );
});

test("a ref that itself contains /docs/ is not mistaken for the path", () => {
  assert.deepEqual(
    editOnGithubFrom({
      source_url: blob("feat/docs/tweak", "docs/index.md"),
      source_path: "docs/index.md",
    }),
    { owner: "coder", repo: "coder", sha: "feat/docs/tweak", path: "docs/index.md" },
  );
});

test("the parts rebuild the synced URL exactly, the way Fumadocs assembles them", () => {
  const source_url = blob("release/2.36", "docs/admin/users.md");
  const parts = editOnGithubFrom({ source_url, source_path: "docs/admin/users.md" });
  assert.ok(parts);
  assert.equal(
    `https://github.com/${parts.owner}/${parts.repo}/blob/${parts.sha}/${parts.path}`,
    source_url,
  );
});

test("no link without both keys", () => {
  assert.equal(editOnGithubFrom({}), undefined);
  assert.equal(editOnGithubFrom({ source_url: blob("main", "docs/index.md") }), undefined);
  assert.equal(editOnGithubFrom({ source_path: "docs/index.md" }), undefined);
});

test("no link when the URL is not a GitHub blob URL ending in the recorded path", () => {
  for (const source_url of [
    "https://gitlab.com/coder/coder/-/blob/main/docs/index.md",
    "https://github.com/coder/coder/tree/main/docs/index.md",
    "https://github.com/coder/coder/blob/main/docs/other.md",
    "https://github.com/coder/coder/blob//docs/index.md",
    "http://github.com/coder/coder/blob/main/docs/index.md",
  ]) {
    assert.equal(
      editOnGithubFrom({ source_url, source_path: "docs/index.md" }),
      undefined,
      source_url,
    );
  }
});
