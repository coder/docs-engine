"use client";
import { useSidebar } from "fumadocs-ui/components/sidebar/base";
import { useEffect, useRef } from "react";

const DRAWER_ID = "nd-sidebar-mobile";
const OPEN_OVERLAY =
  '[role="dialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]';

function headerToggle(): HTMLElement | null {
  const toggles = document.querySelectorAll<HTMLElement>(`[aria-controls="${DRAWER_ID}"]`);
  return [...toggles].find((toggle) => !toggle.closest(`#${DRAWER_ID}`)) ?? null;
}

function focusIsLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active.closest(`#${DRAWER_ID}`) !== null;
}

/**
 * Keyboard support Fumadocs' mobile drawer lacks: Escape closes it, and
 * closing it from inside hands focus back to the header toggle.
 */
export function DrawerKeyboard({
  open,
  setOpen,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current && !open && focusIsLost()) headerToggle()?.focus();
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector(OPEN_OVERLAY)) return;
      event.preventDefault();
      headerToggle()?.focus();
      setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  return null;
}

export function MobileDrawerKeyboard() {
  const { open, setOpen, mode } = useSidebar();
  return <DrawerKeyboard open={open && mode === "drawer"} setOpen={setOpen} />;
}
