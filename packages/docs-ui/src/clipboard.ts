"use client";

import { useEffect, useRef, useState } from "react";

// As long as fumadocs' useCopyButton shows its check.
export const COPIED_MS = 1500;

/**
 * Resolves `true` once `write` settles and `false` when the browser refuses it;
 * rejects with any other error, so a real bug still reaches Sentry.
 */
// NotAllowedError covers an unfocused tab, a permissions policy, and a ClipboardItem the browser won't take.
export async function refusalToFalse(write: Promise<void>): Promise<boolean> {
  try {
    await write;
    return true;
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") return false;
    throw error;
  }
}

/**
 * Fumadocs' `useCopyButton`, checked only when `copy` resolves `true`. A re-click
 * keeps the check until its copy settles, and a copy that settles after unmount
 * sets no state and starts no timer.
 */
export function useCopyFeedback(
  copy: () => Promise<boolean>,
): [checked: boolean, onClick: () => Promise<void>] {
  const [checked, setChecked] = useState(false);
  const timeoutRef = useRef<number | undefined>(undefined);
  // Set in the effect rather than useRef(true), so StrictMode's remount sets it again.
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      window.clearTimeout(timeoutRef.current);
    };
  }, []);

  const onClick = async () => {
    window.clearTimeout(timeoutRef.current);
    const copied = await copy();
    if (!mountedRef.current) return;
    setChecked(copied);
    if (copied) timeoutRef.current = window.setTimeout(() => setChecked(false), COPIED_MS);
  };

  return [checked, onClick];
}
