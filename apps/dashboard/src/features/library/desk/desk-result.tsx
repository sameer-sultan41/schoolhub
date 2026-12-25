import type { ReactNode } from "react";

/** What the last scan did, read out as it changes. The region is always in the page: one that
 * arrives with its text is not announced. */
export function DeskResult({ title, children }: { title?: string; children?: ReactNode }) {
  return (
    <div role="status" className="text-sm">
      {title && (
        <>
          <bdi className="block font-medium">{title}</bdi>
          <span className="text-muted-foreground">{children}</span>
        </>
      )}
    </div>
  );
}
