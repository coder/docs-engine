"use client";

import { type VideoHTMLAttributes, useEffect, useRef } from "react";
import { onMotionPreferenceChange, prefersReducedMotion } from "./motion-preference.js";

type VideoProps = Omit<VideoHTMLAttributes<HTMLVideoElement>, "autoPlay" | "controls"> & {
  autoPlay?: boolean;
};

/**
 * A `<video>` that always shows its controls, so a reader can pause it
 * (WCAG 2.2.2). When the source asks for autoplay, playback starts after
 * mount and only if the reader has not asked for reduced motion; the markup
 * never carries `autoplay`, so server and client render the same HTML and a
 * reduced-motion reader's browser never starts the video on its own. If the
 * reader switches to reduced motion later, an autoplaying video pauses, and it
 * never resumes by itself when they switch back.
 */
export function LocalVideoPlayer({ autoPlay, children, ...props }: VideoProps) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current;
    if (!autoPlay || !video) return;
    // Autoplay can be refused by the browser; the controls remain.
    if (!prefersReducedMotion()) void video.play()?.catch(() => {});
    return onMotionPreferenceChange(() => {
      if (prefersReducedMotion()) video.pause();
    });
  }, [autoPlay]);

  return (
    // oxlint-disable-next-line jsx-a11y/media-has-caption -- caption <track>s arrive as children from the page source.
    <video ref={ref} {...props} controls>
      {children}
    </video>
  );
}
