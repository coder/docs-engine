import {
  DisplayPreferencesScript,
  coderFaviconIconsFor,
  screenshotBackdropStyle,
} from "@coder/docs-next";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./global.css";

// The same DOCS_BASE_PATH that next.config applies to routes and assets;
// metadata icon URLs and the CSS backdrop below do not get it automatically.
const basePath = (process.env.DOCS_BASE_PATH ?? "").replace(/\/+$/, "");

export const metadata: Metadata = {
  title: { template: "%s | Coder Docs", default: "Coder Docs" },
  icons: coderFaviconIconsFor(basePath),
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <DisplayPreferencesScript />
      </head>
      <body className="flex min-h-screen flex-col" style={screenshotBackdropStyle(basePath)}>
        {children}
      </body>
    </html>
  );
}
