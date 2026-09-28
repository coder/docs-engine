import type { ReactElement } from "react";
import { DiscordIcon, GitHubIcon, LinkedInIcon, XIcon, YouTubeIcon } from "./social-icons.js";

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
    icon: <GitHubIcon />,
  },
  {
    name: "X",
    href: "https://twitter.com/coderhq",
    icon: <XIcon />,
  },
  {
    name: "LinkedIn",
    href: "https://www.linkedin.com/company/coderhq/",
    icon: <LinkedInIcon />,
  },
  {
    name: "Discord",
    href: "https://cdr.co/discord-t4v3GFQdEF",
    icon: <DiscordIcon />,
  },
  {
    name: "YouTube",
    href: "https://www.youtube.com/channel/UCWexK_ECcUU3vEIdb-VYkfw",
    icon: <YouTubeIcon />,
  },
];
