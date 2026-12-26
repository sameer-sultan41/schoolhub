"use client";

import type { ReactNode } from "react";

import { HrAiLabel } from "@/features/hr/shared/hr-ai-label";
import {
  ChildListCard,
  type ChildListCardProps,
} from "@/features/inventory/shared/child-list-card";

export interface InsightPanelProps<T> extends ChildListCardProps<T> {
  /** One sentence on how the list is worked out. */
  explanation: ReactNode;
}

/** One insight: that it only advises, how it is worked out, then its rows with their figures. */
export function InsightPanel<T>({ explanation, ...list }: InsightPanelProps<T>) {
  return (
    <section aria-label={list.title} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <HrAiLabel kind="advisory" />
        <p className="text-sm text-muted-foreground">{explanation}</p>
      </div>
      <ChildListCard {...list} />
    </section>
  );
}
