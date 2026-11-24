import { createOpenApiDataLoader, createOpenApiRenderBody } from "@coder/docs-next/openapi";

export const renderApiReference = createOpenApiRenderBody(
  createOpenApiDataLoader(process.cwd(), (versionId) => versionId),
);
