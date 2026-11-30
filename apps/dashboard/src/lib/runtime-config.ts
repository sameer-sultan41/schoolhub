/**
 * Runtime values the browser needs, rendered by the root layout from server env
 * (`publicRuntimeConfig()` in env.ts) and recorded here by `RuntimeConfigProvider`.
 * Client-safe: no env read, no `server-only`.
 */
export interface RuntimeConfig {
  apiBaseUrl: string;
  platformDomain: string;
}

let current: RuntimeConfig | null = null;

export function setRuntimeConfig(config: RuntimeConfig): void {
  current = config;
}

/** For non-React code (the API client); React code uses `useRuntimeConfig()`. */
export function getRuntimeConfig(): RuntimeConfig {
  if (!current) throw new Error("Runtime config read before RuntimeConfigProvider rendered");
  return current;
}
