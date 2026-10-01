"use client";

import { type VideoHTMLAttributes, useEffect, useRef } from "react";

/**
 * Whether motion is reduced right now: the reader's stored choice from the
 * display settings panel (`data-motion` on the root) wins, else the system
 * setting. Mirrors `prefersReducedMotion` in `@coder/docs-next`.
 */
function prefersReducedMotion(): boolean {
  const stored = document.documentElement.getAttribute("data-motion");
  if (stored === "reduced") return true;
  if (stored === "full") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type VideoProps = Omit<VideoHTMLAttributes<HTMLVideoElement>, "autoPlay" | "controls"> & {
  autoPlay?: boolean;
};

/**
 * A `<video>` that always shows its controls, so a reader can pause it
 * (WCAG 2.2.2). When the source asks for autoplay, playback starts after
 * mount and only if the reader has not asked for reduced motion; the markup
 * never carries `autoplay`, so server and client render the same HTML and a
 * reduced-motion reader's browser never starts the video on its own.
 */
export function LocalVideoPlayer({ autoPlay, children, ...props }: VideoProps) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (!autoPlay || prefersReducedMotion()) return;
    // Autoplay can be refused by the browser; the controls remain.
    void ref.current?.play()?.catch(() => {});
  }, [autoPlay]);

  return (
    // oxlint-disable-next-line jsx-a11y/media-has-caption -- caption <track>s arrive as children from the page source.
    <video ref={ref} {...props} controls>
      {children}
    </video>
  );
}
