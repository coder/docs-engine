import { coderFaviconIcons, DocsShell } from "@coder/docs-next";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { source } from "@/lib/source";
import "./global.css";

export const metadata: Metadata = {
  title: { template: "%s | Coder Docs", default: "Coder Docs" },
  icons: coderFaviconIcons,
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-screen flex-col">
        <DocsShell source={source}>{children}</DocsShell>
      </body>
    </html>
  );
}
