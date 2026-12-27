import type { ReactNode } from "react";
import { Badge, type BadgeProps } from "@schoolhub/ui";

export interface RecordCardProps {
  title: string;
  /** The line under the title: kind, place, dates. */
  facts: readonly string[];
  notes?: string | null;
  status: { label: string; variant: BadgeProps["variant"] };
  /** Why an action below can't be used yet. */
  hint?: ReactNode;
  actions?: ReactNode;
}

/** One kept record with a status (a document, a qualification) and what can be done with it. */
export function RecordCard({ title, facts, notes, status, hint, actions }: RecordCardProps) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
          <span className="text-sm font-medium text-foreground">{title}</span>
          <span className="text-xs text-muted-foreground">{facts.join(" · ")}</span>
        </div>
        <Badge variant={status.variant} appearance="light" className="shrink-0">
          {status.label}
        </Badge>
      </div>
      {notes && <p className="text-sm wrap-anywhere text-muted-foreground">{notes}</p>}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      {hint}
    </li>
  );
}
