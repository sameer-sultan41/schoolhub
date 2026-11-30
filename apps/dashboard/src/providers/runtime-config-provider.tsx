"use client";

import { createContext, type ReactNode, useContext, useState } from "react";
import { type RuntimeConfig, setRuntimeConfig } from "@/lib/runtime-config";

const RuntimeConfigContext = createContext<RuntimeConfig | null>(null);

/** Gives client components the server's runtime config; the root layout renders it once. */
export function RuntimeConfigProvider({
  config,
  children,
}: {
  config: RuntimeConfig;
  children: ReactNode;
}) {
  // Recorded before any child renders, so the API client can read it from the first fetch.
  useState(() => {
    setRuntimeConfig(config);
    return null;
  });
  return <RuntimeConfigContext.Provider value={config}>{children}</RuntimeConfigContext.Provider>;
}

export function useRuntimeConfig(): RuntimeConfig {
  const config = useContext(RuntimeConfigContext);
  if (!config) throw new Error("useRuntimeConfig must be used inside RuntimeConfigProvider");
  return config;
}
