import type { DocVersion } from "@coder/docs-config";

// The deploy-config version list: the sanctioned override path until
// coder/coder ships docs/versions.json (refer to DOCS-773). The mainline
// release is `latest` and serves at the site root; `main` is the development
// preview under /@main. Adding a version means adding an entry here and a
// collection slot in source.config.ts. Release TAGS are used rather than release/*
// branches: cloning from a local coder/coder checkout propagates tags but not
// that checkout's remote-tracking branches, so tags work against both a local
// clone and the GitHub URL (and pin the preview to an exact release).
const real: DocVersion[] = [
  { id: "2.37", label: "v2.37", ref: "v2.37.0", channel: "mainline", latest: true },
  { id: "2.36", label: "v2.36", ref: "v2.36.4", channel: "stable" },
  { id: "2.35", label: "v2.35", ref: "v2.35.7", channel: "security" },
  { id: "2.34", label: "v2.34", ref: "v2.34.9", channel: "esr" },
  { id: "2.29", label: "v2.29", ref: "v2.29.19", channel: "esr" },
  { id: "main", label: "main", ref: "main", channel: "development" },
];

// Without DOCS_REPO the sync generates a three-ref fixture git repo so CI and
// fresh clones build offline; these ids mirror its refs.
const fixture: DocVersion[] = [
  { id: "0.2", label: "v0.2", ref: "release/0.2", channel: "mainline", latest: true },
  { id: "0.1", label: "v0.1", ref: "release/0.1", channel: "stable" },
  { id: "main", label: "main", ref: "main", channel: "development" },
];

export const versions: DocVersion[] = process.env.DOCS_REPO ? real : fixture;
