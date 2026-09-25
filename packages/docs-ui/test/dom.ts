import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Parsed by the jsdom that test/jsdom-setup.mjs installs, so tests query the DOM instead of matching markup as text.
export function renderToFragment(node: ReactNode): DocumentFragment {
  const template = document.createElement("template");
  template.innerHTML = renderToStaticMarkup(node);
  return template.content;
}
