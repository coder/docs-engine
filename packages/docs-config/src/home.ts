// The docs home page's content file, `docs/home.json` in the corpus, and the
// rules it is held to. Provisional: the file's location, format, and owner are
// open questions for the engine, and only the home page prototype reads it.
//
// The corpus is untrusted (refer to the "Security: the corpus is untrusted"
// section of packages/docs-transforms/README.md), so the file is data only:
// links are docs routes or a short allowlist of external hosts, icons and
// logos are names the engine looks up in its own static maps, and every string
// has a length cap. Titles default to the linked page's own, so the file names
// pages rather than copying them.
import { z } from "zod";

/** Phosphor icon names the file may use; the engine maps each to its component. */
export const HOME_ICON_NAMES = [
  "ArrowsLeftRight",
  "BookOpenText",
  "ChatsCircle",
  "DownloadSimple",
  "GearSix",
  "HardDrives",
  "IdentificationBadge",
  "Key",
  "Laptop",
  "Password",
  "Plugs",
  "Robot",
  "RocketLaunch",
  "ShieldCheck",
  "Stack",
  "Terminal",
  "TerminalWindow",
  "WifiSlash",
] as const;
export type HomeIconName = (typeof HOME_ICON_NAMES)[number];

/** Brand marks the file may use; the engine maps each to a file it ships. */
export const HOME_LOGO_NAMES = [
  "aws",
  "azure",
  "claude",
  "codex",
  "copilot",
  "cursor",
  "docker",
  "gcp",
  "github",
  "google",
  "jetbrains",
  "junie",
  "kubernetes",
  "microsoft",
  "okta",
  "opencode",
  "vscode",
  "zed",
] as const;
export type HomeLogoName = (typeof HOME_LOGO_NAMES)[number];

/** External hosts a help link may point at. Everything else must be a docs route. */
export const HOME_EXTERNAL_HOSTS: ReadonlySet<string> = new Set([
  "coder.com",
  "github.com",
  "discord.gg",
  "discord.com",
]);

/** Largest file the engine reads. The real file is about 6 KB. */
export const MAX_HOME_FILE_BYTES = 64 * 1024;

const text = (max: number) => z.string().trim().min(1).max(max);

// A docs route with an optional heading fragment: `/install`,
// `/admin/setup#tls--reverse-proxy`. No scheme, no `//` host, no query, no
// `..` segment. Segments are separated by exactly one slash and dots only sit
// between characters, so no input can make the pattern backtrack.
const SEGMENT = "[A-Za-z0-9_~-]+(?:\\.[A-Za-z0-9_~-]+)*";
export const HOME_ROUTE_PATTERN = new RegExp(
  `^/(?:${SEGMENT}(?:/${SEGMENT})*/?)?(?:#[A-Za-z0-9_-]+)?$`,
);
const route = z
  .string()
  .max(200)
  .regex(HOME_ROUTE_PATTERN, "must be a docs route such as /install or /admin/setup#tls");

const externalUrl = z
  .string()
  .max(200)
  .refine(
    (value) => {
      try {
        const url = new URL(value);
        return url.protocol === "https:" && HOME_EXTERNAL_HOSTS.has(url.hostname);
      } catch {
        return false;
      }
    },
    `must be an https URL on ${[...HOME_EXTERNAL_HOSTS].join(", ")}`,
  );

// A link to a docs page: the route alone takes the page's own title, or an
// object overrides the title.
const pageLink = z.union([route, z.object({ href: route, title: text(60).optional() }).strict()]);

const button = z.object({ href: route, title: text(40) }).strict();

const iconName = z.enum(HOME_ICON_NAMES);
const logoName = z.enum(HOME_LOGO_NAMES);

export const homeFileSchema = z
  .object({
    hero: z
      .object({
        title: text(60),
        // Defaults to the home page's own description (README.md front matter).
        description: text(240).optional(),
        primary: button,
        secondary: button,
      })
      .strict(),
    install: z
      .object({
        title: text(60),
        steps: z
          .array(z.object({ comment: text(60), command: text(120) }).strict())
          .min(1)
          .max(3),
        windows: text(120).optional(),
        link: button,
      })
      .strict(),
    popular: z.array(pageLink).min(1).max(10),
    audiences: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9-]{1,40}$/),
            label: text(40),
            title: text(60),
            description: text(200),
            icon: iconName,
            href: route,
            links: z.array(pageLink).min(1).max(8),
          })
          .strict(),
      )
      .min(1)
      .max(6),
    integrations: z
      .array(
        z
          .object({
            label: text(40),
            items: z
              .array(
                z
                  .object({
                    name: text(40),
                    href: route,
                    logo: logoName.optional(),
                    icon: iconName.optional(),
                  })
                  .strict()
                  .refine((item) => (item.logo === undefined) !== (item.icon === undefined), {
                    message: "set exactly one of logo or icon",
                  }),
              )
              .min(1)
              .max(6),
          })
          .strict(),
      )
      .max(6),
    // The section cards are the sidebar's top-level sections, in sidebar
    // order; the file only leaves some out and picks their icons.
    sections: z
      .object({
        exclude: z.array(route).max(20).default([]),
        icons: z.record(route, iconName).default({}),
      })
      .strict(),
    help: z
      .object({
        title: text(60),
        text: text(200),
        links: z
          .array(z.object({ title: text(40), href: z.union([route, externalUrl]) }).strict())
          .min(1)
          .max(3),
      })
      .strict(),
  })
  .strict();

export type HomeFile = z.infer<typeof homeFileSchema>;

export type HomeFileParseResult = { ok: true; data: HomeFile } | { ok: false; issues: string[] };

/**
 * Parse and validate the file's text. Strips a UTF-8 byte order mark, which
 * Windows editors add and JSON.parse rejects; CRLF line endings are JSON
 * whitespace and need no handling.
 */
export function parseHomeFile(raw: string): HomeFileParseResult {
  const textValue = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  let json: unknown;
  try {
    json = JSON.parse(textValue);
  } catch (error) {
    return { ok: false, issues: [`not valid JSON: ${(error as Error).message}`] };
  }
  const result = homeFileSchema.safeParse(json);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map(
        (issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`,
      ),
    };
  }
  return { ok: true, data: result.data };
}
