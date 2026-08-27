import type { BaseLayoutProps } from "fumadocs-ui/layouts/shared";
import { CoderMark } from "@coder/docs-ui";

const appName = "Coder Docs";

// The corpus is rendered from the public coder/coder repository. Used for the
// GitHub link in the top navigation.
const githubRepo = "coder/coder";

/**
 * Base Fumadocs layout options: the Coder brand mark + title in the nav and the
 * GitHub link. Shallow-merged with `overrides` so a consumer can retitle the
 * nav, point the GitHub link elsewhere, or add links without restating the
 * defaults; top-level keys in `overrides` win.
 */
export function createBaseOptions(overrides?: Partial<BaseLayoutProps>): BaseLayoutProps {
  return {
    nav: {
      title: (
        <span className="inline-flex items-center gap-2 font-medium">
          <CoderMark className="size-5 text-fd-foreground" />
          {appName}
        </span>
      ),
    },
    githubUrl: `https://github.com/${githubRepo}`,
    ...overrides,
  };
}

/** The default base options with no overrides. */
export function baseOptions(): BaseLayoutProps {
  return createBaseOptions();
}
