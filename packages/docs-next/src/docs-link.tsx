"use client";
import NextLink from "next/link";
import type { ComponentProps, FC } from "react";

type LinkProps = ComponentProps<"a"> & { prefetch?: boolean };

/** Fumadocs' framework link, with full URLs left to the browser: Next would treat a same-origin one as a docs page and prefetch it. */
export function withPlainAbsoluteLinks(AppLink: FC<LinkProps>): FC<LinkProps> {
  return function DocsLink({ href, prefetch, children, ...props }: LinkProps) {
    if (href !== undefined && (/^\w+:/.test(href) || href.startsWith("//")))
      return (
        <a {...props} href={href}>
          {children}
        </a>
      );
    return (
      <AppLink {...props} href={href} prefetch={prefetch}>
        {children}
      </AppLink>
    );
  };
}

export const DocsLink = withPlainAbsoluteLinks(({ href = "#", ...props }) => (
  <NextLink {...props} href={href} />
));
