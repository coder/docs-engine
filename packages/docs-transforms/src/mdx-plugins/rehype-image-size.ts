// Give every local image its intrinsic width and height, so the browser
// reserves the image's box before it loads instead of shifting the page.

export type HastNode = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
  [key: string]: unknown;
};

export interface ImageDimensions {
  width: number;
  height: number;
}

/** Intrinsic sizes keyed by served path (`/images/x.png`). */
export type ImageSizes = Readonly<Record<string, ImageDimensions>>;

export interface RehypeImageSizeOptions {
  sizes?: ImageSizes;
}

function lookup(src: unknown, sizes: ImageSizes): ImageDimensions | undefined {
  if (typeof src !== "string" || !src.startsWith("/") || src.startsWith("//")) return undefined;
  const pathname = src.replace(/[?#].*$/, "");
  if (Object.hasOwn(sizes, pathname)) return sizes[pathname];
  try {
    const decoded = decodeURI(pathname);
    return Object.hasOwn(sizes, decoded) ? sizes[decoded] : undefined;
  } catch {
    return undefined;
  }
}

function numeric(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) && value > 0 ? value : undefined;
  if (typeof value === "string" && /^\d+(\.\d+)?$/.test(value.trim())) {
    const n = Number(value);
    return n > 0 ? n : undefined;
  }
  return undefined;
}

function sizeImage(props: Record<string, unknown>, sizes: ImageSizes): void {
  const size = lookup(props.src, sizes);
  if (!size || size.width <= 0 || size.height <= 0) return;
  const hasWidth = props.width !== undefined && props.width !== null;
  const hasHeight = props.height !== undefined && props.height !== null;
  if (!hasWidth && !hasHeight) {
    props.width = size.width;
    props.height = size.height;
  } else if (hasWidth && !hasHeight) {
    const width = numeric(props.width);
    if (width !== undefined) props.height = Math.round((width * size.height) / size.width);
  } else if (hasHeight && !hasWidth) {
    const height = numeric(props.height);
    if (height !== undefined) props.width = Math.round((height * size.width) / size.height);
  }
}

function visit(node: HastNode, sizes: ImageSizes): void {
  if (node.type === "element" && node.tagName === "img" && node.properties) {
    sizeImage(node.properties, sizes);
  }
  if (node.children) {
    for (const child of node.children) visit(child, sizes);
  }
}

export function rehypeImageSize({ sizes = {} }: RehypeImageSizeOptions = {}) {
  return (tree: HastNode): void => {
    visit(tree, sizes);
  };
}
