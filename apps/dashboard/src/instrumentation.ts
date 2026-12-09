/** Runs once at server start: an invalid environment crashes the task before it takes traffic. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./lib/env");
  }
}
