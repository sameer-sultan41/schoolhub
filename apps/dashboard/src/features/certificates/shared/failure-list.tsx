import type { ReactNode } from "react";

/** The people or documents an action was refused for, each with its reason. */
export function FailureList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className="flex flex-col gap-2" aria-label={label}>
      {children}
    </ul>
  );
}

export function FailureItem({ name, reason }: { name: ReactNode; reason: string }) {
  return (
    <li className="flex flex-col gap-0.5 rounded-md border border-border px-3 py-2">
      <span className="text-sm font-medium text-foreground">{name}</span>
      <span className="text-sm text-muted-foreground">{reason}</span>
    </li>
  );
}
