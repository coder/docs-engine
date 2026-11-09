export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { sentryServerOptions } = await import("./lib/store-failure-report");
  const options = sentryServerOptions(process.env);
  if (!options) return;
  const { init } = await import("@sentry/nextjs");
  init(options);
}
