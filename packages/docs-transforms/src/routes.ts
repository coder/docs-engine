// Pure route and ordering logic for the docs sync: path-to-route mapping,
// collision detection, and per-directory meta.json order. No I/O, no side effects.
import type { Manifest, ManifestNode } from "@coder/docs-config";
import {
  isIndexFile,
  lastSeg,
  normalizeManifestPath,
  slugSegment,
  titleCase,
} from "./transform.js";

interface MappedPath {
  outRel: string;
  route: string;
}

interface ManifestMeta {
  title?: string;
  description?: string;
  state?: string[];
}

interface ManifestModel {
  manifestMeta: Map<string, ManifestMeta>;
  manifestPathByRoute: Map<string, string | undefined>;
  routeOrder: Map<string, number>;
  childOrderByDir: Map<string, string[]>;
}

interface DirEntry {
  files: Set<string>;
  subdirs: Set<string>;
}

interface MetaItem {
  name: string;
  route: string;
  isDir: boolean;
}

// Every directory route implied by the corpus (for docs/a/b/c.md: "a" and "a/b").
export function buildDirRoutes(allMd: string[]): Set<string> {
  return new Set(
    allMd.flatMap((rel) => {
      const dirSlugs = rel.split("/").slice(0, -1).map(slugSegment);
      return dirSlugs.map((_, i) => dirSlugs.slice(0, i + 1).join("/"));
    }),
  );
}

// Map a docs-relative markdown path to its output file (outRel) and route.
// A file whose route equals a directory becomes that directory's index.md.
export function mapMdPath(relPath: string, dirRoutes: Set<string>): MappedPath {
  const parts = relPath.split("/");
  const base = parts.pop() as string;
  const dirSlugs = parts.map(slugSegment);
  if (isIndexFile(base)) {
    const route = dirSlugs.join("/");
    const outRel = `${route ? `${route}/` : ""}index.md`;
    return { outRel, route };
  }
  const route = [...dirSlugs, slugSegment(base)].join("/");
  if (dirRoutes.has(route)) {
    return { outRel: `${route}/index.md`, route };
  }
  return { outRel: `${route}.md`, route };
}

// Map every markdown file to { outRel, route } and return the output paths that
// more than one source maps to, as collisions for the caller to fail on.
export function buildFileMap(
  allMd: string[],
  dirRoutes: Set<string>,
): {
  fileMap: Map<string, MappedPath>;
  collisions: { outRel: string; sources: string[] }[];
} {
  const fileMap = new Map<string, MappedPath>();
  const byOut = new Map<string, string[]>();
  for (const rel of allMd) {
    const mapped = mapMdPath(rel, dirRoutes);
    fileMap.set(rel, mapped);
    const sources = byOut.get(mapped.outRel);
    if (sources) sources.push(rel);
    else byOut.set(mapped.outRel, [rel]);
  }
  const collisions = [...byOut]
    .filter(([, sources]) => sources.length > 1)
    .map(([outRel, sources]) => ({ outRel, sources }));
  return { fileMap, collisions };
}

// Resolve a manifest node's `path` to its route, or null when the node has no
// path (a pure grouping node).
export function manifestRoute(node: ManifestNode, dirRoutes: Set<string>): string | null {
  return node.path ? mapMdPath(normalizeManifestPath(node.path), dirRoutes).route : null;
}

// Walk the manifest once, deriving route metadata, first-seen order, and
// per-directory child order. A route listed twice keeps its first occurrence.
export function buildManifestModel(manifest: Manifest, dirRoutes: Set<string>): ManifestModel {
  const manifestMeta = new Map<string, ManifestMeta>();
  const manifestPathByRoute = new Map<string, string | undefined>();
  const routeOrder = new Map<string, number>();
  const childOrderByDir = new Map<string, string[]>();
  let order = 0;

  function walk(nodes: ManifestNode[] | undefined): void {
    for (const node of nodes || []) {
      const r = manifestRoute(node, dirRoutes);
      if (r !== null) {
        if (!manifestMeta.has(r)) {
          manifestMeta.set(r, {
            title: node.title,
            description: node.description,
            ...(node.state ? { state: node.state } : {}),
          });
          manifestPathByRoute.set(r, node.path);
        }
        if (!routeOrder.has(r)) routeOrder.set(r, order++);
      }
      if (node.children?.length) {
        const childRoutes = node.children
          .map((child) => manifestRoute(child, dirRoutes))
          .filter((x): x is string => x !== null);
        if (r !== null && r !== "") childOrderByDir.set(r, childRoutes);
        walk(node.children);
      }
    }
  }
  walk(manifest.routes);

  // Root children are the top-level dirs/files in the order their manifest
  // section introduces them. A section with no page of its own (the homepage-
  // mapped About, or a grouping node) contributes the dirs its subtree owns, so
  // about/ and support/ land at About's position instead of after every section.
  const seenRoot = new Set<string>();
  const rootOrder: string[] = [];
  const pushRootSeg = (route: string | null): void => {
    const seg = route ? route.split("/")[0] : "";
    if (seg && !seenRoot.has(seg)) {
      seenRoot.add(seg);
      rootOrder.push(seg);
    }
  };
  const collectRootSegs = (node: ManifestNode): void => {
    pushRootSeg(manifestRoute(node, dirRoutes));
    for (const child of node.children || []) collectRootSegs(child);
  };
  for (const node of manifest.routes || []) {
    const r = manifestRoute(node, dirRoutes);
    if (r) pushRootSeg(r);
    else collectRootSegs(node);
  }
  childOrderByDir.set("", rootOrder);

  return { manifestMeta, manifestPathByRoute, routeOrder, childOrderByDir };
}

// Manifest routes with no backing source file (deleted or renamed), returned
// for the caller to fail on instead of dropping them silently from the sidebar.
export function findUnbackedManifestRoutes(
  routeOrder: Map<string, number>,
  manifestPathByRoute: Map<string, string | undefined>,
  backedRoutes: Set<string>,
): { route: string; path: string | null }[] {
  return [...routeOrder.keys()]
    .filter((route) => !backedRoutes.has(route))
    .map((route) => ({
      route,
      path: manifestPathByRoute.get(route) ?? null,
    }));
}

// Output paths to rewrite so a directory whose only page is its own index.md is
// written as a flat page (x/index.md -> x.md), which Fumadocs makes a page node
// rather than a folder with no children. Same route; the root index never moves.
export function flattenLoneIndexPages(outRels: string[]): Map<string, string> {
  // How many pages sit anywhere under each directory, counted in one pass.
  const pagesUnder = new Map<string, number>();
  for (const outRel of outRels) {
    for (let i = outRel.indexOf("/"); i !== -1; i = outRel.indexOf("/", i + 1)) {
      const dir = outRel.slice(0, i);
      pagesUnder.set(dir, (pagesUnder.get(dir) ?? 0) + 1);
    }
  }
  const flat = new Map<string, string>();
  for (const outRel of outRels) {
    const match = /^(.+)\/index\.md$/i.exec(outRel);
    if (!match) continue;
    const dir = match[1] as string;
    if (pagesUnder.get(dir) === 1) flat.set(outRel, `${dir}.md`);
  }
  return flat;
}

// The files and subdirectories under each directory route to be written.
export function buildDirModel(outRels: string[]): Map<string, DirEntry> {
  const dirModel = new Map<string, DirEntry>();
  function ensureDir(d: string): DirEntry {
    if (!dirModel.has(d)) {
      dirModel.set(d, { files: new Set(), subdirs: new Set() });
    }
    return dirModel.get(d) as DirEntry;
  }
  ensureDir("");
  for (const outRel of outRels) {
    const parts = outRel.split("/");
    const base = parts.pop() as string;
    let prev = "";
    for (let i = 0; i < parts.length; i++) {
      const cur = parts.slice(0, i + 1).join("/");
      ensureDir(cur);
      ensureDir(prev).subdirs.add(parts[i] as string);
      prev = cur;
    }
    if (!/^index\.md$/i.test(base)) {
      ensureDir(parts.join("/")).files.add(base.replace(/\.md$/, ""));
    }
  }
  return dirModel;
}

// Lowest manifest order of route or anything beneath it, so a directory sorts by
// the earliest-ordered page it contains (Infinity when nothing under it is ordered).
function minOrderUnder(route: string, routeOrder: Map<string, number>): number {
  return [...routeOrder]
    .filter(([r]) => r === route || r.startsWith(`${route}/`))
    .reduce((best, [, o]) => Math.min(best, o), Number.POSITIVE_INFINITY);
}

// Sort key tuple for a meta.json entry: bucket 0 = listed in manifest child order,
// 1 = ordered by own manifest position, 2 = unlisted (falls to the end by name).
function sortKey(
  item: MetaItem,
  childOrder: string[],
  routeOrder: Map<string, number>,
): [number, number] {
  const pos = childOrder.indexOf(item.route);
  if (pos >= 0) return [0, pos];
  const ord = item.isDir ? minOrderUnder(item.route, routeOrder) : routeOrder.get(item.route);
  if (ord !== undefined && ord !== Number.POSITIVE_INFINITY) return [1, ord];
  return [2, 0];
}

// meta.json for a flat corpus nested by its manifest: each page with children
// becomes a folder holding no files, whose `pagesIndex` and `pages` reach back
// to the flat pages with `../`, so the sidebar nests while every URL stays flat.
export function buildManifestNestedMeta(
  manifest: Manifest,
  dirRoutes: Set<string>,
  written: Set<string>,
): { dir: string; title: string | null; pagesIndex?: string; pages: string[] }[] {
  const metas: { dir: string; title: string | null; pagesIndex?: string; pages: string[] }[] = [];
  const seen = new Set<string>();
  const hasWritten = (node: ManifestNode): boolean => {
    const r = manifestRoute(node, dirRoutes);
    return (r !== null && written.has(r)) || (node.children ?? []).some(hasWritten);
  };
  function walk(nodes: ManifestNode[] | undefined, dir: string, depth: number): string[] {
    const up = "../".repeat(depth);
    const names: string[] = [];
    for (const node of nodes ?? []) {
      const r = manifestRoute(node, dirRoutes);
      if (r === null || !written.has(r)) {
        // A grouping node, or a page dropped in lenient mode, lists its children in its place.
        const inlined = walk(node.children, dir, depth);
        if (r === null && node.title && inlined.length > 0) names.push(`---${node.title}---`);
        names.push(...inlined);
        continue;
      }
      if (seen.has(r)) continue;
      seen.add(r);
      const children = (node.children ?? []).filter(hasWritten);
      if (r === "" || children.length === 0) {
        names.push(r === "" ? "index" : `${up}${r}`);
        if (r === "") names.push(...walk(children, dir, depth));
        continue;
      }
      const folder = dir ? `${dir}/${r}` : r;
      const meta = { dir: folder, title: node.title || titleCase(r), pagesIndex: `../${up}${r}` };
      metas.push({ ...meta, pages: walk(children, folder, depth + 1) });
      names.push(r);
    }
    return names;
  }
  metas.unshift({ dir: "", title: null, pages: walk(manifest.routes, "", 0) });
  return metas;
}

// meta.json for every directory: a title (null at the root) and the ordered pages
// list, interleaving subdirs and files by sortKey then name; the root gets index first.
export function buildMeta(
  dirModel: Map<string, DirEntry>,
  { routeOrder, childOrderByDir, manifestMeta }: ManifestModel,
): { dir: string; title: string | null; pages: string[] }[] {
  const metas: { dir: string; title: string | null; pages: string[] }[] = [];
  for (const [dir, model] of dirModel) {
    const childOrder = childOrderByDir.get(dir) || [];
    const toItem =
      (isDir: boolean) =>
      (name: string): MetaItem => ({
        name,
        route: dir === "" ? name : `${dir}/${name}`,
        isDir,
      });
    const items = [...[...model.subdirs].map(toItem(true)), ...[...model.files].map(toItem(false))];
    items.sort((a, b) => {
      const ka = sortKey(a, childOrder, routeOrder);
      const kb = sortKey(b, childOrder, routeOrder);
      return ka[0] - kb[0] || ka[1] - kb[1] || a.name.localeCompare(b.name);
    });

    const pages = items.map((i) => i.name);
    if (dir === "") pages.unshift("index");

    const title = dir === "" ? null : manifestMeta.get(dir)?.title || titleCase(lastSeg(dir));
    metas.push({ dir, title, pages });
  }
  return metas;
}
