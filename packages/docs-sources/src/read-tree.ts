import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { DocFile, DocImage, DocSource } from "@coder/docs-config";
import { parseManifest } from "./manifest";

/** File extensions read as documentation content when none are configured. */
const DEFAULT_DOC_EXTENSIONS = [".md", ".mdx"];

/** File extensions read as servable images when none are configured. */
const DEFAULT_IMAGE_EXTENSIONS = [
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
];

export interface ReadDocTreeOptions {
  /** Manifest filename relative to the docs root. Defaults to `manifest.json`. */
  manifestFile?: string;
  /** Extensions counted as doc files, lowercase and dot-prefixed. */
  docExtensions?: readonly string[];
  /** Extensions counted as images, lowercase and dot-prefixed. */
  imageExtensions?: readonly string[];
  /**
   * Descend into dot-directories and read dotfiles (for example coder/coder's
   * `.style/`). Defaults to `false` so tooling folders stay out of the content.
   */
  includeDotfiles?: boolean;
}

interface TreeEntry {
  /** POSIX path relative to the docs root. */
  relPath: string;
  /** Absolute filesystem path. */
  absPath: string;
}

/**
 * Read one docs version's tree from disk into a raw `DocSource`: every doc file
 * as raw Markdown, the parsed `manifest.json`, and every image mapped to the
 * root-absolute URL it is served at (a file at `images/icons/home.svg` becomes
 * `/images/icons/home.svg`). Parsing and transforming the Markdown are the
 * engine's job, not this loader's.
 *
 * This is the shared workhorse behind both providers: `createLocalTreeProvider`
 * calls it directly and `createGitRefsProvider` calls it against a checked-out
 * worktree. Files and images are returned sorted by path for stable output.
 */
export async function readDocTree(
  docsRoot: string,
  options: ReadDocTreeOptions = {},
): Promise<DocSource> {
  const manifestFile = options.manifestFile ?? "manifest.json";
  const docExtensions = options.docExtensions ?? DEFAULT_DOC_EXTENSIONS;
  const imageExtensions = options.imageExtensions ?? DEFAULT_IMAGE_EXTENSIONS;
  const includeDotfiles = options.includeDotfiles ?? false;

  const files: DocFile[] = [];
  const images: DocImage[] = [];
  for (const entry of await walk(docsRoot, includeDotfiles)) {
    const ext = path.extname(entry.relPath).toLowerCase();
    if (docExtensions.includes(ext)) {
      files.push({ path: entry.relPath, content: await readFile(entry.absPath, "utf8") });
    } else if (imageExtensions.includes(ext)) {
      images.push({ path: `/${entry.relPath}`, sourcePath: entry.absPath });
    }
  }
  files.sort(byPath);
  images.sort(byPath);

  const manifestRaw = await readFile(path.join(docsRoot, manifestFile), "utf8");
  const manifest = parseManifest(JSON.parse(manifestRaw));

  return { files, manifest, images };
}

async function walk(root: string, includeDotfiles: boolean): Promise<TreeEntry[]> {
  const entries: TreeEntry[] = [];
  const recurse = async (dir: string): Promise<void> => {
    for (const dirent of await readdir(dir, { withFileTypes: true })) {
      if (!includeDotfiles && dirent.name.startsWith(".")) {
        continue;
      }
      const absPath = path.join(dir, dirent.name);
      if (dirent.isDirectory()) {
        await recurse(absPath);
      } else if (dirent.isFile()) {
        entries.push({ relPath: path.relative(root, absPath).split(path.sep).join("/"), absPath });
      }
    }
  };
  await recurse(root);
  return entries;
}

function byPath(a: { path: string }, b: { path: string }): number {
  if (a.path < b.path) {
    return -1;
  }
  if (a.path > b.path) {
    return 1;
  }
  return 0;
}
