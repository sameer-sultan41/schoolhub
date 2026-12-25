import type { ReactNode } from "react";

/** The member or loan a scan found, read out as it appears. The region is always in the page: one
 * that arrives with its text is not announced. */
export function DeskFound({ children }: { children: ReactNode }) {
  return (
    <div role="status">{children && <div className="mb-4 space-y-4 text-sm">{children}</div>}</div>
  );
}
