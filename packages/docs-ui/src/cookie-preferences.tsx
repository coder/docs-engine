"use client";

import { useEffect } from "react";

// The argument coder.com's own footer passes to Osano's drawer opener.
const OSANO_DRAWER_ID = "osano-cm-dom-info-dialog-open";

type OsanoWindow = Window & { Osano?: { cm?: { showDrawer?: (id: string) => void } } };

/**
 * The footer control that reopens coder.com's consent manager (Osano) so a
 * reader can change their choice. It opens a dialog Osano owns, whose id is
 * generated at runtime, so it names no `aria-controls` target.
 */
export function CookiePreferencesButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      data-cookie-preferences=""
      className={`inline-flex min-h-6 items-center self-start text-start hover:text-fd-accent-foreground ${className ?? ""}`.trim()}
      onClick={() => (window as OsanoWindow).Osano?.cm?.showDrawer?.(OSANO_DRAWER_ID)}
    >
      Cookie preferences
    </button>
  );
}

/**
 * Adds Osano's script to the head after React has hydrated the page. Osano
 * patches `Node.prototype` DOM methods as it loads, and loading it after
 * hydration keeps those patches out of React's first commit.
 */
export function OsanoScript({ src }: { src: string }) {
  useEffect(() => {
    if (document.querySelector("script[data-osano]")) return;
    const script = document.createElement("script");
    script.async = true;
    script.src = src;
    script.dataset.osano = "";
    document.head.appendChild(script);
  }, [src]);
  return null;
}
