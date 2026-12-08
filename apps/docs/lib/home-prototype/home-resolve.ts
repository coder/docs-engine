// Resolves a validated home file into the props the landing page renders.
import type { HomeFile, HomeIconName as IconName, HomeLogoName } from "@coder/docs-config";

/** Brand mark files by name; `tone` and `invertInDark` control theme inversion. */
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
  openshift: { file: "openshift.svg", tone: "dark" },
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
  terminal: Omit<HomeFile["terminal"], "link"> & { link?: HomeFile["terminal"]["link"] };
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

// Lookup keys drop the trailing slash, except the root "/".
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
  const terminalLink = check(file.terminal.link.href, "terminal.link")
    ? file.terminal.link
    : undefined;

  const excluded = new Set(file.sections.exclude.map(normalize));
  const icons = new Map(
    Object.entries(file.sections.icons).map(([route, icon]) => [normalize(route), icon]),
  );
  const descriptions = new Map(
    Object.entries(file.sections.descriptions).map(([route, text]) => [normalize(route), text]),
  );

  const props: HomeProps = {
    hero,
    terminal: { title: file.terminal.title, steps: file.terminal.steps, link: terminalLink },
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
        description: descriptions.get(normalize(section.href)) ?? section.description,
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
