interface Identity {
  tag: string;
  id: string;
  label: string | null;
  text: string;
}

function identify(element: HTMLElement): Identity {
  return {
    tag: element.tagName,
    id: element.id,
    label: element.getAttribute("aria-label"),
    text: element.textContent?.trim() ?? "",
  };
}

function findEquivalent(identity: Identity): HTMLElement | null {
  if (identity.id) {
    const byId = document.getElementById(identity.id);
    if (byId) return byId;
  }
  for (const element of document.getElementsByTagName(identity.tag)) {
    if (
      element instanceof HTMLElement &&
      element.getAttribute("aria-label") === identity.label &&
      (element.textContent?.trim() ?? "") === identity.text &&
      element.getClientRects().length > 0
    ) {
      return element;
    }
  }
  return null;
}

function focusIsFree(): boolean {
  const active = document.activeElement;
  return !active || active === document.body;
}

/**
 * Focuses `target`, or, when a client-side navigation re-renders the page and
 * replaces it, the element that took its place.
 */
export function returnFocusTo(target: HTMLElement, { timeoutMs = 5000 } = {}): void {
  const identity = identify(target);
  const replace = (): boolean => {
    if (!focusIsFree()) return true;
    const replacement = findEquivalent(identity);
    replacement?.focus({ preventScroll: true });
    return replacement !== null;
  };
  target.focus({ preventScroll: true });
  if (!target.isConnected && replace()) return;
  const observer = new MutationObserver(() => {
    if (!target.isConnected && replace()) stop();
  });
  const onFocusIn = (event: FocusEvent) => {
    if (event.target !== target) stop();
  };
  const timer = setTimeout(stop, timeoutMs);
  function stop() {
    observer.disconnect();
    document.removeEventListener("focusin", onFocusIn);
    clearTimeout(timer);
  }
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("focusin", onFocusIn);
}
