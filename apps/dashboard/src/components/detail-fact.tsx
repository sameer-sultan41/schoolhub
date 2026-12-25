import type { ReactNode } from "react";

export interface DetailFactProps {
  label: string;
  children: ReactNode;
}

/** One label and value of a record's detail, inside a `<dl>`. */
export function DetailFact({ label, children }: DetailFactProps) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium break-words text-foreground">{children}</dd>
    </div>
  );
}
