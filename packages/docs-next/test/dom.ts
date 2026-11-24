import type { TestContext } from "node:test";
import { act, type ReactNode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";

// Parsed by the jsdom that test/jsdom-setup.mjs installs, so tests query the DOM instead of matching markup as text.
export function renderToFragment(node: ReactNode): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = renderToStaticMarkup(node);
  return template.content;
}

/**
 * Mounts `node` in a container in the document, rendered on the client or,
 * with `hydrate`, server-rendered and then hydrated as a page would be.
 * Unmounted and removed when the test ends.
 */
export async function mountClient(
  t: TestContext,
  node: ReactNode,
  { hydrate = false }: { hydrate?: boolean } = {},
): Promise<HTMLElement> {
  const container = document.body.appendChild(document.createElement("div"));
  let root: Root | undefined;
  if (hydrate) {
    container.innerHTML = renderToString(node);
    await act(async () => {
      root = hydrateRoot(container, node);
    });
  } else {
    root = createRoot(container);
    await act(async () => root?.render(node));
  }
  t.after(async () => {
    await act(async () => root?.unmount());
    container.remove();
  });
  return container;
}

/** Types `text` into a controlled input the way a reader does: React sees the value change. */
export async function typeInto(input: HTMLInputElement, text: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
