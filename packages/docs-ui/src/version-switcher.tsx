/**
 * One entry in the version switcher: a version `id`, its display `label`, the
 * `href` to navigate to when picked (already resolved by the host to the
 * equivalent page or the version home), an optional support-line `channel`
 * badge, and whether it is the version currently being viewed.
 */
export interface VersionSwitcherOption {
  id: string;
  label: string;
  href: string;
  channel?: string;
  current?: boolean;
}

// Display text for the known support-line channels. An unknown channel falls
// back to its raw key so the badge still renders.
const CHANNEL_LABELS: Record<string, string> = {
  mainline: "Mainline",
  stable: "Stable",
  security: "Security",
  esr: "ESR",
  development: "Development",
};

function ChannelBadge({ channel }: { channel: string }) {
  return (
    <span className="ml-2 shrink-0 rounded-full border border-fd-border px-1.5 py-0.5 text-[10px] font-medium uppercase leading-none tracking-wide text-fd-muted-foreground">
      {CHANNEL_LABELS[channel] ?? channel}
    </span>
  );
}

// A plain disclosure chevron. Inline SVG (rather than an icon dependency) keeps
// this a decorative affordance, not one of the content icons the switcher omits.
function Chevron({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4 6l4 4 4-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The docs version switcher: a disclosure dropdown styled like the Fumadocs
 * sidebar product switcher but without item icons, flagging each version's
 * support-line `channel` (mainline, stable, security, esr, main). It is purely
 * presentational - the host resolves each option's `href` and marks the
 * `current` one - so it never imports `next/*` and renders the same in a static
 * export and a server app. It uses a native `<details>` element, so it opens
 * without JavaScript.
 */
export function VersionSwitcher({
  options,
  className,
}: {
  options: VersionSwitcherOption[];
  className?: string;
}) {
  const current = options.find((option) => option.current) ?? options[0];
  if (!current) return null;
  return (
    <details className={`group ${className ?? ""}`.trim()}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-lg border border-fd-border bg-fd-secondary/50 px-2.5 py-1.5 text-sm font-medium text-fd-foreground hover:bg-fd-accent">
        <span className="flex min-w-0 items-center">
          <span className="truncate">{current.label}</span>
          {current.channel ? <ChannelBadge channel={current.channel} /> : null}
        </span>
        <Chevron className="size-4 shrink-0 text-fd-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <ul className="mt-1 flex flex-col gap-0.5 rounded-lg border border-fd-border bg-fd-popover p-1">
        {options.map((option) => (
          <li key={option.id}>
            <a
              href={option.href}
              aria-current={option.current ? "true" : undefined}
              data-current={option.current ? "true" : undefined}
              className="flex items-center rounded-md px-2 py-1.5 text-sm text-fd-popover-foreground hover:bg-fd-accent data-[current=true]:bg-fd-accent data-[current=true]:font-medium"
            >
              <span className="min-w-0 truncate">{option.label}</span>
              {option.channel ? <ChannelBadge channel={option.channel} /> : null}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
