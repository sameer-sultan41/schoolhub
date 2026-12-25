"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";
import { Alert } from "@schoolhub/ui";

import { createScanWatch, type ScanWatch } from "./scan-watch";

const ScanWatchContext = createContext<ScanWatch | null>(null);

export function useScanWatch(): ScanWatch {
  const watch = useContext(ScanWatchContext);
  if (!watch) throw new Error("useScanWatch must be used within ScanWatchProvider");
  return watch;
}

/** One watch for the whole desk, as there is one scanner, and the line that says a scan was lost.
 * The line stays until a whole code is accepted. */
export function ScanWatchProvider({ children }: { children: ReactNode }) {
  const t = useTranslations("library");
  const deskRef = useRef<HTMLDivElement>(null);
  const [missedCount, setMissedCount] = useState(0);
  const [watch] = useState(() =>
    createScanWatch({
      onMissed: () => {
        setMissedCount((count) => count + 1);
      },
      onAccepted: () => {
        setMissedCount(0);
      },
    }),
  );

  useLayoutEffect(() => {
    if (!deskRef.current) return undefined;
    return watch.attach(deskRef.current);
  }, [watch]);

  return (
    <ScanWatchContext.Provider value={watch}>
      <div ref={deskRef} className="space-y-5">
        {/* Keyed, so a second lost scan is read out too. */}
        {missedCount > 0 && (
          <Alert key={missedCount} variant="warning" appearance="light">
            {t("desk.scanAgain")}
          </Alert>
        )}
        {children}
      </div>
    </ScanWatchContext.Provider>
  );
}
