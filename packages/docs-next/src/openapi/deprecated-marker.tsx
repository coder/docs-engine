/** The visible "Deprecated" label beside a deprecated operation, in the sidebar and on its card. */
export function DeprecatedMarker() {
  return (
    <span className="docs-state-pill docs-deprecated-pill" data-tone="orange">
      Deprecated<span className="sr-only"> endpoint</span>
    </span>
  );
}
