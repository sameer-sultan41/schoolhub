import type { ReactNode } from "react";

/** One labelled value in a sheet's `<dl>`. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words whitespace-pre-wrap text-foreground">
        {children}
      </dd>
    </div>
  );
}
