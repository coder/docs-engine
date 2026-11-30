import type { ReactNode } from "react";
import { VersionedShell } from "@/lib/versioned-shell";
import "../mockups.css";

// Mockup A keeps the real docs shell: sidebar, navbar search, version switcher.
export default function Layout({ children }: { children: ReactNode }) {
  return <VersionedShell slug={[]}>{children}</VersionedShell>;
}
