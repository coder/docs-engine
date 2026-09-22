import type { ReactNode } from "react";
import { VersionedShell } from "@/lib/versioned-shell";

// The shell itself lives in lib/versioned-shell.tsx, shared with the
// not-found page: Next renders `app/not-found.tsx` inside the root layout
// alone, never inside this one, so both build the shell from the same code.
export default async function VersionedLayout({
  params,
  children,
}: {
  params: Promise<{ slug?: string[] }>;
  children: ReactNode;
}) {
  const { slug } = await params;
  return <VersionedShell slug={slug}>{children}</VersionedShell>;
}
