import { CODER_SOCIAL_LINKS, CoderMark } from "@coder/docs-ui";
import type { BaseLayoutProps, LinkItemType } from "fumadocs-ui/layouts/shared";
import { DisplaySettings } from "./display-settings.js";

const appName = "Coder Docs";

/**
 * The icon bar's social links (GitHub first, then the profiles coder.com's
 * footer lists), each opening in a new tab and saying so in its accessible
 * name.
 */
export function socialLinkItems(): LinkItemType[] {
  return CODER_SOCIAL_LINKS.map((link) => ({
    type: "icon",
    url: link.href,
    text: link.name,
    label: `${link.name} (opens in a new tab)`,
    icon: link.icon,
    external: true,
  }));
}

/**
 * The icon bar's way back to the main site: Coder's shorthand mark, in this
 * tab, unlike the social links beside it, and drawn in the same round button.
 */
export function homeLinkItem(href: string): LinkItemType {
  return {
    type: "icon",
    url: href,
    text: "Coder home",
    label: "Coder home",
    icon: <CoderMark className="docs-social-icon docs-coder-mark" />,
    external: false,
  };
}

/**
 * Base Fumadocs layout options: the Coder brand mark + title in the nav, the
 * social links (GitHub among them) in the icon bar, and the display settings
 * button in place of the theme switch. Shallow-merged with `overrides` so a
 * consumer can retitle the nav, replace the links, or add links without
 * restating the defaults; top-level keys in `overrides` win.
 */
export function createBaseOptions(overrides?: Partial<BaseLayoutProps>): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2 font-medium">
          <CoderMark className="size-5 text-fd-foreground" />
          {appName}
        </span>
      ),
    },
    links: socialLinkItems(),
    slots: { themeSwitch: DisplaySettings },
    ...overrides,
  };
}

/** The default base options with no overrides. */
export function baseOptions(): BaseLayoutProps {
  return createBaseOptions();
}
