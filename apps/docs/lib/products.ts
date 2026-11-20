import type { PrimaryProduct, ProductRoot } from "@coder/docs-next";
import type { Metadata } from "next";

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

function withHeader<T>(image: T, header: string): T {
  if (typeof image !== "object" || image === null || !("url" in image)) return image;
  if (typeof image.url !== "string") return image;
  const url = new URL(image.url);
  url.searchParams.set("header", header);
  return { ...image, url: url.toString() };
}

function withHeaders<T>(images: T | T[] | undefined, header: string): T | T[] | undefined {
  if (Array.isArray(images)) return images.map((image) => withHeader(image, header));
  return images === undefined ? undefined : withHeader(images, header);
}

/** A product page's metadata: its title, `og:site_name` and card header name the product's docs. */
export function productMetadata(metadata: Metadata, product: string): Metadata {
  const name = `${product} Docs`;
  const { openGraph, twitter } = metadata;
  return {
    ...metadata,
    title: productTitle(metadata.title, product),
    ...(openGraph
      ? { openGraph: { ...openGraph, siteName: name, images: withHeaders(openGraph.images, name) } }
      : {}),
    ...(twitter ? { twitter: { ...twitter, images: withHeaders(twitter.images, name) } } : {}),
  };
}
