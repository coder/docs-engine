// Turns a validated home file into the props the landing page renders, by
// looking every route up in the version's pages: a link without a title takes
// the page's own, a fragment must name a heading on its page, and the section
// cards are the sidebar's top-level sections. A route that resolves to no page
// is left out and reported rather than rendered as a dead link.
import type { HomeFile, HomeIconName as IconName, HomeLogoName } from "@coder/docs-config";

/**
 * The file each brand mark name maps to, in lib/home-prototype/logos. `tone`
 * marks a single-colour mark: "light" is drawn white for dark backgrounds,
 * "dark" is drawn black, and the page inverts it in the theme where it would
 * vanish. Marks without a tone are full colour. `invertInDark` is for full
 * colour marks with white or black detail inside them (the Kubernetes wheel,
 * the JetBrains square), which the dark theme's brightening would flatten.
 */
const LOGOS: Record<HomeLogoName, ResolvedLogo> = {
  aws: { file: "aws.svg", tone: "light" },
  azure: { file: "azure.svg" },
  claude: { file: "claude.svg" },
  codex: { file: "openai-codex.svg", tone: "light" },
  copilot: { file: "github-copilot.svg", tone: "light" },
  cursor: { file: "cursor.svg", tone: "light" },
  docker: { file: "docker.svg" },
  gcp: { file: "gcp.svg" },
  github: { file: "github.svg", tone: "light" },
  google: { file: "google.svg" },
  jetbrains: { file: "jetbrains.svg", invertInDark: true },
  junie: { file: "junie.svg" },
  kubernetes: { file: "k8s.svg", invertInDark: true },
  microsoft: { file: "microsoft.svg" },
  okta: { file: "okta.svg", tone: "light" },
  opencode: { file: "opencode.svg", tone: "light" },
  vscode: { file: "code.svg" },
  zed: { file: "zed.svg", tone: "light" },
};

/** What the resolver needs to know about one page. */
export type PageFacts = { title: string; description?: string; headings: ReadonlySet<string> };

/** The version's pages, as the resolver sees them. */
export interface PageLookup {
  page(path: string): PageFacts | undefined;
  /** Top-level sidebar sections in sidebar order, each with its index page's route. */
  sections(): { href: string; title: string; description?: string }[];
}

export type ResolvedLink = { title: string; href: string; external?: boolean };
export type ResolvedLogo = { file: string; tone?: "light" | "dark"; invertInDark?: boolean };

export type HomeProps = {
  hero: { title: string; description?: string; primary: ResolvedLink; secondary: ResolvedLink };
  install: HomeFile["install"];
  popular: ResolvedLink[];
  audiences: {
    id: string;
    label: string;
    title: string;
    description: string;
    icon: IconName;
    href: string;
    links: ResolvedLink[];
  }[];
  integrations: {
    label: string;
    items: { name: string; href: string; logo?: ResolvedLogo; icon?: IconName }[];
  }[];
  sections: { href: string; title: string; description?: string; icon: IconName }[];
  help: { title: string; text: string; links: ResolvedLink[] };
};

const DEFAULT_SECTION_ICON: IconName = "BookOpenText";

// `/install/` and `/install` are the same page; the lookup is keyed without
// the trailing slash, and `/` stays `/`.
function normalize(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

export function resolveHome(
  file: HomeFile,
  lookup: PageLookup,
  homeRoute = "/",
): { props: HomeProps; issues: string[] } {
  const issues: string[] = [];

  function check(href: string, where: string): PageFacts | undefined {
    const [path = "", fragment] = href.split("#");
    const page = lookup.page(normalize(path));
    if (!page) {
      issues.push(`${where}: ${href} is not a page in this version`);
      return undefined;
    }
    if (fragment !== undefined && !page.headings.has(fragment)) {
      issues.push(`${where}: ${href} names no heading on ${path}`);
      return undefined;
    }
    return page;
  }

  function link(
    entry: string | { href: string; title?: string },
    where: string,
  ): ResolvedLink | undefined {
    const { href, title } = typeof entry === "string" ? { href: entry, title: undefined } : entry;
    const page = check(href, where);
    return page ? { href, title: title ?? page.title } : undefined;
  }

  const links = (entries: (string | { href: string; title?: string })[], where: string) =>
    entries.flatMap((entry, index) => link(entry, `${where}[${index}]`) ?? []);

  const home = lookup.page(normalize(homeRoute));
  const hero = {
    title: file.hero.title,
    description: file.hero.description ?? home?.description,
    primary: link(file.hero.primary, "hero.primary") ?? { ...file.hero.primary },
    secondary: link(file.hero.secondary, "hero.secondary") ?? { ...file.hero.secondary },
  };
  check(file.install.link.href, "install.link");

  const excluded = new Set(file.sections.exclude.map(normalize));
  const icons = new Map(
    Object.entries(file.sections.icons).map(([route, icon]) => [normalize(route), icon]),
  );

  const props: HomeProps = {
    hero,
    install: file.install,
    popular: links(file.popular, "popular"),
    audiences: file.audiences.map((audience, index) => {
      check(audience.href, `audiences[${index}].href`);
      return { ...audience, links: links(audience.links, `audiences[${index}].links`) };
    }),
    integrations: file.integrations.map((row, rowIndex) => ({
      label: row.label,
      items: row.items.flatMap((item, index) => {
        if (!check(item.href, `integrations[${rowIndex}].items[${index}]`)) return [];
        const logo = item.logo ? LOGOS[item.logo] : undefined;
        return [{ name: item.name, href: item.href, logo, icon: item.icon }];
      }),
    })),
    sections: lookup
      .sections()
      .filter((section) => normalize(section.href) !== normalize(homeRoute))
      .filter((section) => !excluded.has(normalize(section.href)))
      .map((section) => ({
        ...section,
        icon: icons.get(normalize(section.href)) ?? DEFAULT_SECTION_ICON,
      })),
    help: {
      title: file.help.title,
      text: file.help.text,
      links: file.help.links.flatMap((entry, index) => {
        if (entry.href.startsWith("https:")) return [{ ...entry, external: true }];
        return check(entry.href, `help.links[${index}]`) ? [entry] : [];
      }),
    },
  };
  return { props, issues };
}
