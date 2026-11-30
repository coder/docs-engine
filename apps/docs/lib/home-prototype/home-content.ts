// Loads the landing page's content. A single-version build (the publisher's
// mode, and the local preview with DOCS_ROOT) reads the corpus's own
// `home.json` beside README.md when it has one; every other build, and a
// corpus file that fails validation, uses the committed fixture, which is in
// the same format. Syncing the file for multi-version builds is left for the
// engine decision this prototype is for.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  MAX_HOME_FILE_BYTES,
  homeFileSchema,
  parseHomeFile,
  stripCodeTitle,
} from "@coder/docs-config";
import { latestSource } from "@/lib/sources";
import { singleVersionFromEnv } from "../../scripts/single-version.mjs";
import fixture from "./home.fixture.json";
import { type HomeProps, type PageLookup, resolveHome } from "./home-resolve";

export const HOME_FILE = "home.json";

export type LoadedHome = {
  props: HomeProps;
  /** Where the content came from, for the prototype's toolbar. */
  from: "corpus" | "fixture";
  issues: string[];
};

function readCorpusFile(): { raw: string } | { issues: string[] } | undefined {
  const docsRoot = process.env.DOCS_ROOT;
  if (!singleVersionFromEnv(process.env) || !docsRoot) return undefined;
  const file = path.join(docsRoot, HOME_FILE);
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return undefined;
  }
  if (size > MAX_HOME_FILE_BYTES) {
    return { issues: [`${HOME_FILE} is ${size} bytes; the limit is ${MAX_HOME_FILE_BYTES}`] };
  }
  return { raw: readFileSync(file, "utf8") };
}

const lookup: PageLookup = {
  page(route) {
    const page = latestSource.getPage(route.split("/").filter(Boolean));
    if (!page) return undefined;
    const title = page.data.nav_title ?? page.data.title ?? route;
    return {
      title: stripCodeTitle(title),
      description: page.data.description,
      headings: new Set(page.data.toc.map((entry) => entry.url.replace(/^#/, ""))),
    };
  },
  sections() {
    // Each top-level section's card takes its sidebar label (the tree node's
    // name, when it is plain text) and its index page's description.
    return latestSource.pageTree.children.flatMap((node) => {
      const url =
        node.type === "page"
          ? node.url
          : node.type === "folder" && !node.root
            ? node.index?.url
            : undefined;
      const page = url ? latestSource.getPage(url.split("/").filter(Boolean)) : undefined;
      if (!url || !page) return [];
      const label = "name" in node && typeof node.name === "string" ? node.name : undefined;
      return [
        {
          href: url,
          title: stripCodeTitle(label ?? page.data.nav_title ?? page.data.title ?? url),
          description: page.data.description,
        },
      ];
    });
  },
};

export function loadHome(): LoadedHome {
  const issues: string[] = [];
  const corpus = readCorpusFile();
  if (corpus && "raw" in corpus) {
    const parsed = parseHomeFile(corpus.raw);
    if (parsed.ok) {
      const resolved = resolveHome(parsed.data, lookup);
      return { props: resolved.props, from: "corpus", issues: resolved.issues };
    }
    issues.push(...parsed.issues.map((issue) => `${HOME_FILE} ${issue}`));
  } else if (corpus) {
    issues.push(...corpus.issues);
  }
  const resolved = resolveHome(homeFileSchema.parse(fixture), lookup);
  return { props: resolved.props, from: "fixture", issues: [...issues, ...resolved.issues] };
}
