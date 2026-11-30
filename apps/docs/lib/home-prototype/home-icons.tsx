import type { HomeIconName as IconName } from "@coder/docs-config";
import type { Icon } from "@phosphor-icons/react";
import {
  ArrowsLeftRight,
  BookOpenText,
  ChatsCircle,
  DownloadSimple,
  GearSix,
  HardDrives,
  IdentificationBadge,
  Key,
  Laptop,
  Password,
  Plugs,
  Robot,
  RocketLaunch,
  ShieldCheck,
  Stack,
  Terminal,
  TerminalWindow,
  WifiSlash,
} from "@phosphor-icons/react/ssr";

// Fixed lookup: the corpus can never import arbitrary modules.
const ICONS: Record<IconName, Icon> = {
  ArrowsLeftRight,
  BookOpenText,
  ChatsCircle,
  DownloadSimple,
  GearSix,
  HardDrives,
  IdentificationBadge,
  Key,
  Laptop,
  Password,
  Plugs,
  Robot,
  RocketLaunch,
  ShieldCheck,
  Stack,
  Terminal,
  TerminalWindow,
  WifiSlash,
};

/** A decorative Phosphor glyph; the text beside it carries the meaning. */
export function HomeIcon({ name, className }: { name: IconName; className?: string }) {
  const Glyph = ICONS[name];
  return <Glyph aria-hidden className={className} />;
}
