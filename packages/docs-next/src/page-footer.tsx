"use client";

import { PageFooter as FumadocsPageFooter } from "fumadocs-ui/layouts/docs/page";
import type { FooterProps } from "fumadocs-ui/layouts/docs/page/slots/footer";
import type { ReactElement } from "react";

/** Fumadocs' previous and next page cards, in the article's `<footer>`. */
export function PageFooter(props: FooterProps): ReactElement {
  return (
    <footer>
      <FumadocsPageFooter {...props} />
    </footer>
  );
}
