import assert from "node:assert/strict";
import test from "node:test";
import type * as PageTree from "fumadocs-core/page-tree";
import { pageNeighbours, slimPageTree } from "./slim-tree.js";

const tree = {
  $id: "root",
  $ref: { folder: "", meta: "meta.json" },
  type: "root",
  name: "Docs",
  description: undefined,
  children: [
    {
      $id: "index.md",
      $ref: "index.md",
      type: "page",
      name: "Home",
      description: "The home page.",
      icon: undefined,
      url: "/",
    },
    {
      type: "folder",
      name: "Admin",
      root: undefined,
      defaultOpen: undefined,
      collapsible: undefined,
      description: undefined,
      index: {
        $id: "admin/index.md",
        $ref: "admin/index.md",
        type: "page",
        name: "Administration",
        description: "Run Coder.",
        url: "/admin",
      },
      children: [
        { type: "separator", name: "Guides", $id: "sep" },
        {
          $id: "admin/users.md",
          type: "page",
          name: "Users",
          description: "Manage users.",
          url: "/admin/users",
          external: false,
        },
      ],
    },
    {
      $id: "admin.tab",
      type: "folder",
      name: "Admin",
      root: true,
      description: "Manage your deployment.",
      defaultOpen: undefined,
      collapsible: undefined,
      index: undefined,
      children: [
        {
          $id: "admin2/index.md",
          type: "page",
          name: "Overview",
          description: "Overview of admin.",
          url: "/admin2",
        },
      ],
    },
  ],
} as unknown as PageTree.Root;

test("slimPageTree keeps only what the sidebar reads", () => {
  assert.deepEqual(slimPageTree(tree), {
    $id: "root",
    type: "root",
    name: "Docs",
    children: [
      { type: "page", name: "Home", url: "/" },
      {
        type: "folder",
        name: "Admin",
        index: { type: "page", name: "Administration", url: "/admin" },
        children: [
          { type: "separator", name: "Guides" },
          { type: "page", name: "Users", url: "/admin/users", external: false },
        ],
      },
      {
        $id: "admin.tab",
        type: "folder",
        name: "Admin",
        root: true,
        description: "Manage your deployment.",
        children: [{ type: "page", name: "Overview", url: "/admin2" }],
      },
    ],
  });
});

test("slimPageTree leaves the source tree untouched and returns one copy per tree", () => {
  const slim = slimPageTree(tree);
  assert.equal(slimPageTree(tree), slim);
  assert.equal((tree.children[0] as PageTree.Item).description, "The home page.");
});

test("pageNeighbours carries each neighbour's name, url, and description", () => {
  assert.deepEqual(pageNeighbours(tree, "/admin"), {
    previous: { type: "page", name: "Home", url: "/", description: "The home page." },
    next: { type: "page", name: "Users", url: "/admin/users", description: "Manage users." },
  });
  assert.deepEqual(pageNeighbours(tree, "/"), {
    next: { type: "page", name: "Administration", url: "/admin", description: "Run Coder." },
  });
  assert.deepEqual(pageNeighbours(tree, "/missing"), {});
});

test("pageNeighbours skips external pages, like the client footer does", () => {
  // A dedicated fixture: reusing `tree` would mix this scope with the
  // `admin.tab` root folder's own neighbour scope.
  const externalTree = {
    type: "root",
    name: "Docs",
    children: [
      { type: "page", name: "Home", url: "/" },
      { type: "page", name: "Users", url: "/admin/users", external: false },
      { type: "page", name: "Status", url: "https://status.example.com", external: true },
      { type: "page", name: "Licensing", url: "/admin/licensing" },
    ],
  } as unknown as PageTree.Root;
  assert.deepEqual(pageNeighbours(externalTree, "/admin/users"), {
    previous: { type: "page", name: "Home", url: "/" },
    next: { type: "page", name: "Licensing", url: "/admin/licensing" },
  });
});
