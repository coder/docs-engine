/** A product whose docs the site carries. */
export interface DocsProduct {
  /** Stable id. */
  id: string;
  /** The visible name, as search results label a hit. */
  label: string;
  /** One line on what the product is. */
  description: string;
  /** The top-level route its pages live under; the mainline's own pages have none. */
  route?: string;
}

export const CODER_PRODUCT: DocsProduct = {
  id: "coder",
  label: "Coder",
  description:
    "Coder is a self-hosted platform for running AI coding agents and cloud development environments on the infrastructure you control.",
};

/** A product served under its own top-level route. */
export type RoutedDocsProduct = DocsProduct & { route: string };

export const CODE_SERVER_PRODUCT: RoutedDocsProduct = {
  id: "code-server",
  label: "code-server",
  description: "code-server runs VS Code on a remote server, accessible through the browser.",
  route: "code-server",
};

/** Products with their own top-level route; anything else is Coder's. */
export const ROUTED_PRODUCTS: readonly RoutedDocsProduct[] = [CODE_SERVER_PRODUCT];

/**
 * The product a site-relative page URL (`/code-server/install/#x`) belongs to,
 * by its first path segment alone, so the answer never depends on page content.
 */
export function productForUrl(url: string): DocsProduct {
  if (!url.startsWith("/") || url.startsWith("//")) return CODER_PRODUCT;
  const first = url.slice(1).split(/[/?#]/, 1)[0];
  return ROUTED_PRODUCTS.find((product) => product.route === first) ?? CODER_PRODUCT;
}
