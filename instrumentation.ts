/** Runs once per server instance at startup: fail fast on bad env. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.SKIP_ENV_VALIDATION !== "1") {
    const { env } = await import("@/lib/env");
    env();
  }
}
