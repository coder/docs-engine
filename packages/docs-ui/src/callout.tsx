import { Callout as FumadocsCallout } from "fumadocs-ui/components/callout";
import type { ComponentProps } from "react";

/** Fumadocs' Callout with the `docs-callout` class the brand callout styles in docs-theme target. */
export function Callout({ className, ...props }: ComponentProps<typeof FumadocsCallout>) {
  return (
    <FumadocsCallout
      className={className ? `docs-callout ${className}` : "docs-callout"}
      {...props}
    />
  );
}
