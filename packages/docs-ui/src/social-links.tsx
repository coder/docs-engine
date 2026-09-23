import {
  DiscordLogo,
  GithubLogo,
  LinkedinLogo,
  XLogo,
  YoutubeLogo,
} from "@phosphor-icons/react/ssr";
import type { ReactElement } from "react";

/** One of Coder's community or social profiles. */
export interface SocialLink {
  /** The service's name, which the link's accessible name is built from. */
  name: string;
  href: string;
  /** Decorative: the name carries the meaning. */
  icon: ReactElement;
}

/**
 * Coder's profiles in the order coder.com's footer lists them, with the docs'
 * own GitHub target (the repository the pages are written in) in place of the
 * footer's organization link.
 */
export const CODER_SOCIAL_LINKS: readonly SocialLink[] = [
  {
    name: "GitHub",
    href: "https://github.com/coder/coder",
    icon: <GithubLogo weight="fill" aria-hidden />,
  },
  {
    name: "X",
    href: "https://twitter.com/coderhq",
    icon: <XLogo weight="fill" aria-hidden />,
  },
  {
    name: "LinkedIn",
    href: "https://www.linkedin.com/company/coderhq/",
    icon: <LinkedinLogo weight="fill" aria-hidden />,
  },
  {
    name: "Discord",
    href: "https://cdr.co/discord-t4v3GFQdEF",
    icon: <DiscordLogo weight="fill" aria-hidden />,
  },
  {
    name: "YouTube",
    href: "https://www.youtube.com/channel/UCWexK_ECcUU3vEIdb-VYkfw",
    icon: <YoutubeLogo weight="fill" aria-hidden />,
  },
];
