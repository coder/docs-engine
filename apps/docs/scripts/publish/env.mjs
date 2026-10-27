// Shared by the publish scripts (cleanup, mirror, plan, reconcile, release-schedule).
export function need(name) {
  const v = process.env[name];
  if (!v) throw new Error(`${name} must be set`);
  return v;
}
