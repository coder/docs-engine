import { GTM_CONTAINER_ID } from "./analytics.js";
import { isObject } from "./json.js";

export type DocsEventData = Record<string, string | number | boolean>;

/** Pushes `event` to the Tag Manager data layer once the container has loaded, and otherwise drops it, since the container replays anything queued before consent. */
export function trackDocsEvent(event: `docs_${string}`, data: DocsEventData = {}): void {
  if (typeof window === "undefined") return;
  const containers: unknown = Reflect.get(window, "google_tag_manager");
  if (!isObject(containers) || !(GTM_CONTAINER_ID in containers)) return;
  const layer: unknown = Reflect.get(window, "dataLayer");
  if (Array.isArray(layer)) layer.push({ event, ...data });
}
