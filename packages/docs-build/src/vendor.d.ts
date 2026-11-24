declare module "swagger2openapi" {
  export function convertObj(
    swagger: unknown,
    options: Record<string, unknown>,
  ): Promise<{ openapi: Record<string, unknown>; patches?: number; warnings?: unknown[] }>;
}

declare module "oas-validator" {
  export function validate(
    openapi: unknown,
    options: Record<string, unknown>,
  ): Promise<{ valid: boolean; warnings?: unknown[] }>;
}
