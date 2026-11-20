import type { PrimaryProduct, ProductRoot } from "@coder/docs-next";

export const primaryProduct: PrimaryProduct = {
  label: "Coder",
  description: "Cloud development environments",
};

// One entry per product with its own folder beside Coder's pages; the route is
// where sync-docs.mjs syncs it (CODE_SERVER_ROUTE). Overlaps CODE_SERVER_PRODUCT
// in @coder/docs-config once the llms change lands; switch to that then.
export const products: ProductRoot[] = [
  { route: "code-server", label: "code-server", description: "VS Code in the browser" },
];

// The layout's template names Coder Docs; a product's pages name the product's docs instead.
export function productTitle(title: unknown, product: unknown): { absolute: string } {
  // A page's own absolute title (its seo_title) is already complete.
  if (typeof title === "object" && title !== null && "absolute" in title) {
    if (typeof title.absolute === "string") return { absolute: title.absolute };
  }
  const name = typeof product === "string" ? product : "";
  return { absolute: typeof title === "string" ? `${title} | ${name} Docs` : `${name} Docs` };
}
