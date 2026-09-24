import { OSANO_SCRIPT_URL, analyticsEnabled, consentBootstrapScript } from "@coder/docs-config";
import {
  DisplayPreferencesScript,
  coderFaviconIconsFor,
  screenshotBackdropStyle,
} from "@coder/docs-next";
import { OsanoScript } from "@coder/docs-ui";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./global.css";

// The same DOCS_BASE_PATH that next.config applies to routes and assets;
// metadata icon URLs and the CSS backdrop below do not get it automatically.
const basePath = (process.env.DOCS_BASE_PATH ?? "").replace(/\/+$/, "");

// coder.com's consent manager and tag manager, for the public site only.
const analytics = analyticsEnabled(process.env);

export const metadata: Metadata = {
  title: { template: "%s | Coder Docs", default: "Coder Docs" },
  icons: coderFaviconIconsFor(basePath),
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <DisplayPreferencesScript />
        {analytics ? (
          <script
            id="consent-mode"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: a fixed build-time string, no reader input.
            dangerouslySetInnerHTML={{ __html: consentBootstrapScript() }}
          />
        ) : null}
      </head>
      <body className="flex min-h-screen flex-col" style={screenshotBackdropStyle(basePath)}>
        {children}
        {analytics ? <OsanoScript src={OSANO_SCRIPT_URL} /> : null}
      </body>
    </html>
  );
}
