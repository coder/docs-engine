import { lstat, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  type DocFile,
  type DocImage,
  type DocSource,
  type Experiment,
  IMAGE_EXTENSIONS,
  type ManifestIssue,
  type ManifestMode,
  VIDEO_EXTENSIONS,
  parseExperiments,
  parseManifest,
} from "@coder/docs-config";
import { readGitLastModified } from "./last-modified.js";

/** File extensions read as documentation content when none are configured. */
const DEFAULT_DOC_EXTENSIONS = [".md", ".mdx"];

/** Default per-file size cap for doc files and images: 25 MiB. */
export const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Default per-file size cap for videos (`VIDEO_EXTENSIONS`): 200 MiB. A
 * screencast is routinely tens of megabytes, so the image cap would reject
 * it with a message that reads like a size-limit bug rather than "video too
 * big"; the aggregate cap still bounds the whole tree.
 */
export const DEFAULT_MAX_MEDIA_FILE_BYTES = 200 * 1024 * 1024;

/** Default aggregate size cap across one version's doc files and images: 1 GiB. */
export const DEFAULT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

/**
 * Default cap on the number of doc files and images in one version's tree:
 * 50,000. coder/coder's `docs/` holds a few thousand, so the cap only ever
 * trips on a tree that is being used to exhaust the build.
 */
export const DEFAULT_MAX_FILES = 50_000;

export interface ReadDocTreeOptions {
  /** Manifest filename relative to the docs root. Defaults to `manifest.json`. */
  manifestFile?: string;
  /**
   * `parseManifest` mode. Defaults to `strict`; `lenient` skips defective
   * route nodes and returns them as `DocSource.manifestIssues`.
   */
  manifestMode?: ManifestMode;
  /** Extensions counted as doc files, lowercase and dot-prefixed. */
  docExtensions?: readonly string[];
  /** Extensions counted as images, lowercase and dot-prefixed. */
  imageExtensions?: readonly string[];
  /**
   * Descend into dot-directories and read dotfiles (for example coder/coder's
   * `.style/`). Defaults to `false` so tooling folders stay out of the content.
   */
  includeDotfiles?: boolean;
  /**
   * Per-file size cap in bytes for doc files and images. Defaults to
   * `DEFAULT_MAX_FILE_BYTES` (25 MiB).
   */
  maxFileBytes?: number;
  /**
   * Per-file size cap in bytes for videos (`VIDEO_EXTENSIONS`). Defaults to
   * `DEFAULT_MAX_MEDIA_FILE_BYTES` (200 MiB).
   */
  maxMediaFileBytes?: number;
  /**
   * Aggregate size cap in bytes across every doc file and image in one
   * version's tree. Defaults to `DEFAULT_MAX_TOTAL_BYTES` (1 GiB).
   */
  maxTotalBytes?: number;
  /**
   * Cap on the number of doc files and images read from one version's tree.
   * Defaults to `DEFAULT_MAX_FILES` (50,000).
   */
  maxFiles?: number;
  /** Fill `DocSource.lastModified` from the git history around the tree (`readGitLastModified`). */
  lastModified?: boolean;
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
  const imageExtensions = options.imageExtensions ?? IMAGE_EXTENSIONS;
  const includeDotfiles = options.includeDotfiles ?? false;
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const maxMediaFileBytes = options.maxMediaFileBytes ?? DEFAULT_MAX_MEDIA_FILE_BYTES;
  const maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;

  // The entries under the root are never followed when they are links; the root
  // itself must not be one either, or the walk reads whatever it points at.
  const rootStat = await lstat(docsRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(
      `@coder/docs-sources: ${docsRoot} is ${rootStat.isSymbolicLink() ? "a symbolic link" : "not a directory"}; pass the real docs directory`,
    );
  }

  const files: DocFile[] = [];
  const images: DocImage[] = [];
  let totalBytes = 0;
  let fileCount = 0;
  for (const entry of await walk(docsRoot, includeDotfiles)) {
    const ext = path.extname(entry.relPath).toLowerCase();
    const isDoc = docExtensions.includes(ext);
    const isImage = !isDoc && imageExtensions.includes(ext);
    if (!isDoc && !isImage) {
      continue;
    }
    // The count cap bounds the other half of what a hostile tree can cost —
    // many tiny files each stat'd, read, and later copied — and is checked
    // before the stat so the cap itself never becomes the expensive part.
    fileCount += 1;
    if (fileCount > maxFiles) {
      throw new Error(
        `@coder/docs-sources: the docs tree exceeds the ${maxFiles}-file count limit at ${entry.relPath}`,
      );
    }
    // Size caps bound what one merged blob can make the build read and copy
    // around, failing loudly with the offending path named. Sizes are checked
    // before the read so an oversized file is never pulled into memory.
    const { size } = await stat(entry.absPath);
    const isVideo = VIDEO_EXTENSIONS.includes(ext);
    const cap = isVideo ? maxMediaFileBytes : maxFileBytes;
    if (size > cap) {
      throw new Error(
        `@coder/docs-sources: ${entry.relPath} is ${size} bytes, over the ${cap}-byte per-file limit for ${isVideo ? "videos" : "doc files and images"}`,
      );
    }
    totalBytes += size;
    if (totalBytes > maxTotalBytes) {
      throw new Error(
        `@coder/docs-sources: the docs tree exceeds the ${maxTotalBytes}-byte aggregate size limit at ${entry.relPath}`,
      );
    }
    if (isDoc) {
      files.push({ path: entry.relPath, content: await readFile(entry.absPath, "utf8") });
    } else {
      images.push({ path: `/${entry.relPath}`, sourcePath: entry.absPath });
    }
  }
  files.sort(byPath);
  images.sort(byPath);

  // The manifest is neither a doc extension nor an image extension, so the
  // capped loop above never sees it — and it is the one file read on every
  // load. Cap it the same way: stat before read, so an oversized manifest is
  // never pulled into memory, and count it toward the aggregate.
  const manifestPath = path.join(docsRoot, manifestFile);
  const manifestSize = (await stat(manifestPath)).size;
  if (manifestSize > maxFileBytes) {
    throw new Error(
      `@coder/docs-sources: ${manifestFile} is ${manifestSize} bytes, over the ${maxFileBytes}-byte per-file limit`,
    );
  }
  totalBytes += manifestSize;
  if (totalBytes > maxTotalBytes) {
    throw new Error(
      `@coder/docs-sources: the docs tree exceeds the ${maxTotalBytes}-byte aggregate size limit at ${manifestFile}`,
    );
  }
  const manifestRaw = await readFile(manifestPath, "utf8");
  const manifestIssues: ManifestIssue[] = [];
  const manifest = parseManifest(JSON.parse(manifestRaw), {
    mode: options.manifestMode ?? "strict",
    onIssue: (issue) => manifestIssues.push(issue),
  });

  // The generated experiments list is optional: refs that predate it have no
  // file, and the sync then skips flag validation with a warning. When it is
  // present it must parse, since a silently ignored list would let an unknown
  // flag hide a section in-product.
  const experimentsPath = path.join(docsRoot, "experiments.json");
  let experiments: Experiment[] | undefined;
  const experimentsStat = await stat(experimentsPath).catch(() => undefined);
  if (experimentsStat?.isFile()) {
    if (experimentsStat.size > maxFileBytes) {
      throw new Error(
        `@coder/docs-sources: experiments.json is ${experimentsStat.size} bytes, over the ${maxFileBytes}-byte per-file limit`,
      );
    }
    totalBytes += experimentsStat.size;
    if (totalBytes > maxTotalBytes) {
      throw new Error(
        `@coder/docs-sources: the docs tree exceeds the ${maxTotalBytes}-byte aggregate size limit at experiments.json`,
      );
    }
    try {
      experiments = parseExperiments(JSON.parse(await readFile(experimentsPath, "utf8")));
    } catch (error) {
      throw new Error(
        `@coder/docs-sources: experiments.json: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }

  const source: DocSource = { files, manifest, images };
  if (experiments) source.experiments = experiments;
  if (manifestIssues.length > 0) source.manifestIssues = manifestIssues;
  if (options.lastModified) {
    const dates = await readGitLastModified(docsRoot);
    if (dates) {
      source.lastModified = new Map(
        files.flatMap((file) => {
          const date = dates.get(file.path);
          return date === undefined ? [] : [[file.path, date] as const];
        }),
      );
    }
  }
  return source;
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
