import type { OpenApiLanding } from "@coder/docs-config/client";
import { Card, Cards } from "fumadocs-ui/components/card";
import { Heading } from "fumadocs-ui/components/heading";
import { Fragment } from "react";
import { DeprecatedMarker } from "./deprecated-marker.js";
import { MethodBadge } from "./method-badge.js";

/** A card for each operation: title link, method badge, route and first sentence of its description. */
export function OperationCards({
  operations,
  hrefFor,
}: {
  operations: OpenApiLanding["sections"][number]["operations"];
  hrefFor: (route: string) => string | undefined;
}) {
  return (
    <Cards className="coder-api-cards">
      {operations.map((operation) => {
        const href = hrefFor(operation.route);
        if (href === undefined) return null;
        return (
          <Card
            key={operation.route}
            title={
              <a href={href}>
                {operation.title} <MethodBadge method={operation.method} />
                {operation.deprecated ? (
                  <>
                    {" "}
                    <DeprecatedMarker />
                  </>
                ) : null}
              </a>
            }
            description={
              <>
                <code className="coder-api-route">{operation.path}</code>
                {operation.description ? (
                  <>
                    {" "}
                    <span className="coder-api-card-text">{operation.description}</span>
                  </>
                ) : null}
              </>
            }
          />
        );
      })}
    </Cards>
  );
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
  sections: OpenApiLanding["sections"];
  hrefFor: (route: string) => string | undefined;
}) {
  return sections.map((section) => (
    <Fragment key={section.id}>
      {/* Prose zeroes the margin of whatever follows an h2, as the first section does after bare text. */}
      <Heading as="h2" id={section.id} className="mt-12">
        {section.title}
      </Heading>
      <OperationCards operations={section.operations} hrefFor={hrefFor} />
    </Fragment>
  ));
}
