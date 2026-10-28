"use client";

import { type ReactNode, createContext, useContext } from "react";

const SetupHref = createContext<string | undefined>(undefined);

/** Gives the operation page's samples note the base-path-aware link to the landing page's setup section. */
export function SetupHrefProvider({ href, children }: { href?: string; children: ReactNode }) {
  return <SetupHref value={href}>{children}</SetupHref>;
}

/** The line above the code samples naming the environment variables they read. */
export function SamplesNote() {
  const href = useContext(SetupHref);
  return (
    <p className="mb-2 text-sm text-fd-muted-foreground">
      The samples read <code>CODER_URL</code> and <code>CODER_SESSION_TOKEN</code>
      {href ? (
        <>
          : <a href={href}>set up your environment</a>.
        </>
      ) : (
        "."
      )}
    </p>
  );
}
