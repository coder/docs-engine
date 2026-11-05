"use client";

import { createElement, type ReactNode, useEffect, useState } from "react";

/** The custom element the LikeC4 web component bundle defines. */
const TAG = "likec4-view";
/** Same token rule the remark marker enforces. */
const VIEW_ID = /^[A-Za-z_][\w-]*$/;

let loading: Promise<void> | undefined;

/**
 * Load the generated bundle once per page, from the site's own origin (the
 * docs CSP allows `script-src 'self'`). Resolves only once the custom element
 * is defined; a failed load is forgotten so a later navigation can retry.
 */
function loadBundle(src: string): Promise<void> {
  if (customElements.get(TAG)) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () =>
      customElements.get(TAG) ? resolve() : reject(new Error(`${src} did not define <${TAG}>`));
    script.onerror = () => {
      loading = undefined;
      script.remove();
      reject(new Error(`could not load ${src}`));
    };
    document.head.append(script);
  });
  return loading;
}

function colorScheme(): "dark" | "light" {
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

export interface LikeC4ViewPlayerProps {
  viewId: string;
  /** URL of the generated `likec4-views.js` bundle, already base-path prefixed. */
  src: string;
  /** Fallback content (normally the static image the diagram replaces). */
  children?: ReactNode;
}

/**
 * An interactive LikeC4 diagram: readers can zoom, open an element's details
 * (with its docs links), and drill into nested views. Until the bundle loads,
 * or when it is missing, the fallback children render instead, so the server
 * HTML, the search index, and readers without JavaScript keep the static image.
 */
export function LikeC4ViewPlayer({ viewId, src, children }: LikeC4ViewPlayerProps) {
  const [scheme, setScheme] = useState<"dark" | "light" | null>(null);

  useEffect(() => {
    if (!VIEW_ID.test(viewId)) return;
    let live = true;
    loadBundle(src).then(
      () => live && setScheme(colorScheme()),
      () => {},
    );
    const observer = new MutationObserver(() => live && setScheme((s) => (s ? colorScheme() : s)));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [src, viewId]);

  return (
    <div className="coder-likec4-view my-6" data-view-id={viewId}>
      {scheme
        ? createElement(TAG, {
            key: scheme,
            "view-id": viewId,
            browser: "true",
            "color-scheme": scheme,
          })
        : children}
    </div>
  );
}
