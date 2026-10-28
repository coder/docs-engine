import { Card, Cards } from "fumadocs-ui/components/card";
import { Heading } from "fumadocs-ui/components/heading";
import { Fragment } from "react";
import { MethodBadge } from "./method-badge.js";

/** What the sync's `applyOpenApiReference` records for the landing page's cards. */
export interface OpenApiLandingData {
  route: string;
  setupId: string;
  sections: {
    title: string;
    id: string;
    operations: { route: string; title: string; method: string; description?: string }[];
  }[];
}

/**
 * A card for every operation, under a heading per tag in sidebar order. The
 * cards are server-rendered plain links (no client `Link`, so no prefetch),
 * each stretched over its card by `.coder-api-cards` in the theme.
 */
export function ApiLanding({
  sections,
  hrefFor,
}: {
  sections: OpenApiLandingData["sections"];
  hrefFor: (route: string) => string | undefined;
}) {
  return sections.map((section) => (
    <Fragment key={section.id}>
      {/* Prose zeroes the margin of whatever follows an h2, as the first section does after bare text. */}
      <Heading as="h2" id={section.id} className="mt-12">
        {section.title}
      </Heading>
      <Cards className="coder-api-cards">
        {section.operations.map((operation) => {
          const href = hrefFor(operation.route);
          if (href === undefined) return null;
          return (
            <Card
              key={operation.route}
              title={
                <a href={href}>
                  {operation.title} <MethodBadge method={operation.method} />
                </a>
              }
              description={operation.description}
            />
          );
        })}
      </Cards>
    </Fragment>
  ));
}
