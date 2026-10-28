// Mirrors MethodLabel in fumadocs-openapi 12.5.4 (ui/components/method-label), which the sidebar uses but the package does not export.
const COLORS: Record<string, string> = {
  PUT: "text-yellow-600 dark:text-yellow-400",
  PATCH: "text-orange-600 dark:text-orange-400",
  POST: "text-blue-600 dark:text-blue-400",
  DELETE: "text-red-600 dark:text-red-400",
};

/** An HTTP method as the coloured badge the API reference's sidebar shows beside each operation. */
export function MethodBadge({ method }: { method: string }) {
  const label = method.toUpperCase();
  return (
    <span
      className={`font-mono font-medium text-xs text-nowrap ${COLORS[label] ?? "text-green-600 dark:text-green-400"}`}
    >
      {label}
    </span>
  );
}
