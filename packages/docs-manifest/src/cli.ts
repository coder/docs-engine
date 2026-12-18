#!/usr/bin/env node
import { readFile as readFileFromDisk } from "node:fs/promises";
import {
  BANNER_KEY,
  FEEDBACK_KEY,
  parseBannerItem,
  parseFeedbackItem,
  parseManifestItems,
} from "./items.js";
import { readManifestItemsWithConnection } from "./read-connection.js";
import { assembleVersionsDocument } from "./versions-document.js";
import {
  type GlobalConfigTarget,
  type ManifestWrite,
  createGlobalConfig,
  readManifestItems,
  writeManifestItems,
} from "./write.js";

export type CliCommand =
  | { name: "create"; slug: string }
  | { name: "validate"; file: string }
  | { name: "write"; file: string }
  | { name: "show" };

export interface CliDeps {
  env: Record<string, string | undefined>;
  readFile: (path: string) => Promise<string>;
  now: () => Date;
  writeItems?: (target: GlobalConfigTarget, writes: ManifestWrite[]) => Promise<void>;
  readItems?: (target: GlobalConfigTarget) => Promise<Record<string, unknown>>;
  readItemsWithConnection?: (connection: string) => Promise<Record<string, unknown>>;
  createStore?: (
    target: Omit<GlobalConfigTarget, "configId"> & { slug: string },
  ) => Promise<{ id: string; slug: string }>;
}

const USAGE = `usage:
  docs-manifest create --slug <slug>
  docs-manifest validate --file <items.json>
  docs-manifest write --file <items.json>
  docs-manifest show`;

function flag(argv: string[], name: string): string {
  const index = argv.indexOf(name);
  const value = argv[index + 1];
  if (index === -1 || value === undefined || value.startsWith("--"))
    throw new Error(`${name} is required\n${USAGE}`);
  return value;
}

/**
 * pnpm 10.x forwards a literal `--` separator into the script's argv instead
 * of consuming it, for both `pnpm run manifest -- <command>` and
 * `pnpm --filter <pkg> manifest -- <command>`. Any number of leading `--`
 * tokens are dropped so the documented invocation and the bare form both
 * parse the same way.
 */
function dropLeadingSeparators(argv: string[]): string[] {
  let start = 0;
  while (argv[start] === "--") start++;
  return argv.slice(start);
}

export function parseCliArgs(argv: string[]): CliCommand {
  const [name, ...rest] = dropLeadingSeparators(argv);
  switch (name) {
    case "create":
      return { name, slug: flag(rest, "--slug") };
    case "validate":
      return { name, file: flag(rest, "--file") };
    case "write":
      return { name, file: flag(rest, "--file") };
    case "show":
      return { name };
    default:
      throw new Error(`unknown command ${JSON.stringify(name)}\n${USAGE}`);
  }
}

function required(env: CliDeps["env"], name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

function targetFrom(env: CliDeps["env"]): GlobalConfigTarget {
  return {
    token: required(env, "VERCEL_TOKEN"),
    teamId: required(env, "VERCEL_TEAM_ID"),
    configId: required(env, "DOCS_VERSIONS_GLOBAL_CONFIG_ID"),
  };
}

async function loadItems(deps: CliDeps, file: string): Promise<Record<string, unknown>> {
  const parsed: unknown = JSON.parse(await deps.readFile(file));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file} must be a JSON object keyed by store key`);
  }
  const items = parsed as Record<string, unknown>;
  parseManifestItems(items); // throws ManifestParseError naming the bad key
  // The reader drops a malformed banner or feedback item so a bad switch cannot take /versions.json down; an operator wants the error.
  if (BANNER_KEY in items) parseBannerItem(items[BANNER_KEY]);
  if (FEEDBACK_KEY in items) parseFeedbackItem(items[FEEDBACK_KEY]);
  return items;
}

export async function runCli(command: CliCommand, deps: CliDeps): Promise<string> {
  switch (command.name) {
    case "create": {
      const created = await (deps.createStore ?? createGlobalConfig)({
        token: required(deps.env, "VERCEL_TOKEN"),
        teamId: required(deps.env, "VERCEL_TEAM_ID"),
        slug: command.slug,
      });
      return `created Global Config ${created.slug} with id ${created.id}\nset DOCS_VERSIONS_GLOBAL_CONFIG_ID=${created.id}`;
    }
    case "validate": {
      const items = await loadItems(deps, command.file);
      return JSON.stringify(
        assembleVersionsDocument(parseManifestItems(items), deps.now()),
        null,
        2,
      );
    }
    case "write": {
      const target = targetFrom(deps.env);
      const items = await loadItems(deps, command.file);
      const writes = Object.entries(items).map(([key, value]) => ({ key, value }));
      await (deps.writeItems ?? writeManifestItems)(target, writes);
      return `wrote ${writes.length} item${writes.length === 1 ? "" : "s"} in one request`;
    }
    case "show": {
      const connection = deps.env.DOCS_VERSIONS_GLOBAL_CONFIG;
      const restVariables = ["VERCEL_TOKEN", "VERCEL_TEAM_ID", "DOCS_VERSIONS_GLOBAL_CONFIG_ID"];
      if (!connection && deps.env.CI && !restVariables.some((name) => deps.env[name])) {
        // In CI an unset secret is "", and pointing at VERCEL_TOKEN would invite adding the write token back.
        throw new Error("DOCS_VERSIONS_GLOBAL_CONFIG must be set");
      }
      const items = connection
        ? await (deps.readItemsWithConnection ?? readManifestItemsWithConnection)(connection)
        : await (deps.readItems ?? readManifestItems)(targetFrom(deps.env));
      const manifest = parseManifestItems(items);
      return JSON.stringify(
        { items, versions: assembleVersionsDocument(manifest, deps.now()) },
        null,
        2,
      );
    }
  }
}

const invokedDirectly = process.argv[1]?.endsWith("cli.js") || process.argv[1]?.endsWith("cli.ts");
if (invokedDirectly) {
  Promise.resolve()
    .then(() =>
      runCli(parseCliArgs(process.argv.slice(2)), {
        env: process.env,
        readFile: (path) => readFileFromDisk(path, "utf8"),
        now: () => new Date(),
      }),
    )
    .then((output) => {
      process.stdout.write(`${output}\n`);
    })
    .catch((error: unknown) => {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
